// Vercel serverless function — free tier, no API keys.
//   /api/market?symbols=AAPL,GC=F,^GSPC&interval=1d|60m|15m|5m   → candles + live price per symbol
//   /api/market?search=apple               → ticker search
// Sources: Yahoo (browser-style cookie + crumb), then per-asset backups:
//   crypto → Binance data mirror / Coinbase · gold → PAXG · FX → ECB (Frankfurter)
//   US stocks, ETFs, Nasdaq indices → Nasdaq.com
// Optional: set TWELVEDATA_KEY in Vercel → Settings → Environment Variables (free plan) for
//   intraday US stocks, FX and gold, plus proper daily candles for FX and gold.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const SYM = /^[A-Za-z0-9.\-=^]{1,24}$/;
const CACHE = new Map();            // survives between calls while the function is warm
const TTL = { '1d': 5 * 60e3, '60m': 90e3, '15m': 45e3, '5m': 30e3 };
const IV_SEC = { '1d': 86400, '60m': 3600, '15m': 900, '5m': 300 };
const RANGE = { '1d': '2y', '60m': '6mo', '15m': '1mo', '5m': '5d' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url, { as = 'json', ms = 8000, headers = {} } = {}) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json,text/plain,*/*', 'Accept-Language': 'en-US,en;q=0.9', ...headers }, signal: c.signal });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return as === 'json' ? await r.json() : await r.text();
  } catch (e) { if (e.name === 'AbortError') throw new Error('timeout'); throw e; }
  finally { clearTimeout(t); }
}
const iso = s => new Date(s * 1000).toISOString().slice(0, 10);
const todayUTC = () => new Date().toISOString().slice(0, 10);
function prevDayClose(bars, iv, gmtoff = 0) {
  if (iv === '1d') return bars[bars.length - 2][4];
  const day = t => Math.floor((t + gmtoff) / 86400), d0 = day(bars[bars.length - 1][0]);
  for (let i = bars.length - 2; i >= 0; i--) if (day(bars[i][0]) < d0) return bars[i][4];
  return bars[0][1];
}
function pack(symbol, source, bars, iv, extra = {}) {
  bars = bars.filter(b => b.slice(1, 5).every(Number.isFinite) && b[4] > 0).sort((a, b) => a[0] - b[0]).slice(-520);
  if (bars.length < 2) throw new Error('no bars');
  const last = bars[bars.length - 1], now = Date.now() / 1000;
  return {
    symbol, source, name: symbol, currency: '', exchange: source, type: '', tz: 'UTC', iv,
    price: last[4], priceTime: last[0], prevClose: prevDayClose(bars, iv),
    partial: iv === '1d' ? iso(last[0]) === todayUTC() : now < last[0] + IV_SEC[iv], bars, ...extra,
  };
}

/* ---------- Yahoo (cookie + crumb, like a browser) ---------- */
let AUTH = null;
async function yahooAuth(force) {
  if (AUTH && !force && Date.now() - AUTH.t < 30 * 60e3) return AUTH;
  try {
    const r = await fetch('https://fc.yahoo.com/', { headers: { 'User-Agent': UA }, redirect: 'manual' });
    const list = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
    const cookie = list.map(c => c.split(';')[0]).filter(Boolean).join('; ');
    let crumb = '';
    if (cookie) { try { crumb = (await get('https://query2.finance.yahoo.com/v1/test/getcrumb', { as: 'text', headers: { Cookie: cookie } })).trim(); } catch (e) {} }
    AUTH = { cookie, crumb: /^[\w./-]{5,}$/.test(crumb) ? crumb : '', t: Date.now() };
  } catch (e) { AUTH = { cookie: '', crumb: '', t: Date.now() }; }
  return AUTH;
}
function normalizeYahoo(r, symbol, iv) {
  const m = r.meta || {}, ts = r.timestamp || [];
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
    if ([o, h, l, c].some(v => v == null || !Number.isFinite(v))) continue;
    bars.push([ts[i], o, Math.max(h, o, c), Math.min(l, o, c), c, (q.volume && q.volume[i]) || 0]);
  }
  if (bars.length < 2) throw new Error('no bars');
  bars.splice(0, Math.max(0, bars.length - 520));
  const now = Date.now() / 1000, tp = m.currentTradingPeriod && m.currentTradingPeriod.regular, lastT = bars[bars.length - 1][0];
  const partial = iv !== '1d' ? now < lastT + IV_SEC[iv] : tp && tp.start && tp.end ? now < tp.end && lastT >= tp.start - 6 * 3600 : iso(lastT) === todayUTC();
  return {
    symbol, source: 'yahoo', name: m.longName || m.shortName || symbol,
    currency: m.currency || '', exchange: m.fullExchangeName || m.exchangeName || '', type: m.instrumentType || '', tz: m.exchangeTimezoneName || 'UTC',
    price: Number.isFinite(m.regularMarketPrice) ? m.regularMarketPrice : bars[bars.length - 1][4], priceTime: m.regularMarketTime || lastT,
    prevClose: prevDayClose(bars, iv, m.gmtoffset || 0), partial, bars, iv,
  };
}
let YAHOO_OFF_UNTIL = 0;   // circuit breaker: if Yahoo rate-limits us, use backups for 2 minutes
async function yahoo(symbol, iv) {
  if (Date.now() < YAHOO_OFF_UNTIL) throw new Error('Yahoo rate-limited');
  let err;
  for (let attempt = 0; attempt < 2; attempt++) {
    const a = await yahooAuth(attempt === 1);
    const host = attempt ? 'query1' : 'query2';
    const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${RANGE[iv]}&interval=${iv}&includePrePost=false${a.crumb ? '&crumb=' + encodeURIComponent(a.crumb) : ''}`;
    try {
      const j = await get(url, { ms: 5000, headers: a.cookie ? { Cookie: a.cookie } : {} });
      const r = j && j.chart && j.chart.result && j.chart.result[0];
      if (!r) { const e = new Error((j && j.chart && j.chart.error && j.chart.error.description) || 'not found'); e.status = 404; throw e; }
      return normalizeYahoo(r, symbol, iv);
    } catch (e) {
      err = e;
      if (e.status === 404) break;
      if (!attempt) await sleep(300);
    }
  }
  if (err.status === 429 || err.status === 403) YAHOO_OFF_UNTIL = Date.now() + 2 * 60e3;
  throw new Error('Yahoo ' + err.message);
}

/* ---------- backups ---------- */
const BIV = { '1d': '1d', '60m': '1h', '15m': '15m', '5m': '5m' };
function goldClosed(t) { const d = new Date(t * 1000), wd = d.getUTCDay(), h = d.getUTCHours(); return wd === 6 || (wd === 5 && h >= 22) || (wd === 0 && h < 23); }
async function binance(pair, dropWeekends, iv = '1d') {
  const parse = j => j.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4], +k[5]]);
  let bars;
  try { bars = parse(await get(`https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=${BIV[iv]}&limit=600`)); }
  catch (e) {
    const cb = pair.replace(/USDT$/, '-USD');
    const end = Math.floor(Date.now() / 1000), out = [];
    const g = IV_SEC[iv];
    for (let i = 0; i < 2; i++) {   // Coinbase: max 300 candles per call
      const e2 = end - i * 300 * g, s2 = e2 - 300 * g;
      const j = await get(`https://api.exchange.coinbase.com/products/${cb}/candles?granularity=${g}&start=${new Date(s2 * 1000).toISOString()}&end=${new Date(e2 * 1000).toISOString()}`);
      out.push(...j.map(k => [k[0], +k[3], +k[2], +k[1], +k[4], +k[5]]));
    }
    bars = [...new Map(out.map(b => [b[0], b])).values()];
  }
  if (dropWeekends) bars = iv === '1d' ? bars.filter(b => { const d = new Date(b[0] * 1000).getUTCDay(); return d !== 0 && d !== 6; }) : bars.filter(b => !goldClosed(b[0]));
  return bars;
}
async function frankfurter(from, to) {
  const end = todayUTC(), start = new Date(Date.now() - 730 * 86400e3).toISOString().slice(0, 10);
  const j = await get(`https://api.frankfurter.app/${start}..${end}?from=${from}&to=${to}`);
  const rows = Object.entries(j.rates || {}).map(([d, r]) => [Date.parse(d + 'T15:00:00Z') / 1000, r[to]]);
  // ECB publishes one reference rate per day → synthesize candles from consecutive closes
  return rows.map((r, i) => { const o = i ? rows[i - 1][1] : r[1]; return [r[0], o, Math.max(o, r[1]), Math.min(o, r[1]), r[1], 0]; });
}
const NASDAQ_INDEX = { '^NDX': 'NDX', '^IXIC': 'COMP', '^GSPC': 'SPX', '^DJI': 'INDU', '^RUT': 'RUT' };
async function nasdaq(symbol) {
  const idx = NASDAQ_INDEX[symbol];
  if (!idx && !/^[A-Z]{1,5}(\.[A-Z])?$/.test(symbol)) throw new Error('not a US symbol');
  const sym = (idx || symbol).replace('.', '/');
  const to = todayUTC(), from = new Date(Date.now() - 730 * 86400e3).toISOString().slice(0, 10);
  const num = s => +String(s).replace(/[$,]/g, '');
  const headers = { Accept: 'application/json, text/plain, */*', Origin: 'https://www.nasdaq.com', Referer: 'https://www.nasdaq.com/' };
  let lastErr;
  for (const cls of idx ? ['index'] : ['stocks', 'etf']) {
    try {
      const j = await get(`https://api.nasdaq.com/api/quote/${encodeURIComponent(sym)}/historical?assetclass=${cls}&fromdate=${from}&todate=${to}&limit=9999`, { headers, ms: 7000 });
      const rows = j && j.data && j.data.tradesTable && j.data.tradesTable.rows;
      if (!rows || !rows.length) throw new Error('empty');
      return rows.map(r => { const [m, d, y] = r.date.split('/'); const c = num(r.close); const o = num(r.open) || c; return [Date.parse(`${y}-${m}-${d}T20:00:00Z`) / 1000, o, num(r.high) || Math.max(o, c), num(r.low) || Math.min(o, c), c, num(r.volume) || 0]; });
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
const US_PROXY = { 'ASML.AS': 'ASML', 'SAP.DE': 'SAP', 'MC.PA': 'LVMUY', 'AIR.PA': 'EADSY', 'SIE.DE': 'SIEGY', 'NOVO-B.CO': 'NVO', 'SHEL.L': 'SHEL', 'AZN.L': 'AZN' };
async function backup(symbol, iv) {
  const s = symbol.toUpperCase();
  let m;
  if ((m = s.match(/^([A-Z0-9]{2,10})-USD$/))) return pack(symbol, 'crypto exchange', await binance(m[1] + 'USDT', false, iv), iv, { currency: 'USD', type: 'CRYPTOCURRENCY' });
  if (s === 'GC=F' || s === 'XAUUSD=X') return pack(symbol, 'PAXG (gold token)', await binance('PAXGUSDT', true, iv), iv, { currency: 'USD', type: 'FUTURE' });
  if (iv !== '1d') throw new Error(TD_KEY ? 'intraday for this market needs a paid Twelve Data plan' : 'no intraday backup for this market (add a free Twelve Data key)');
  if ((m = s.match(/^([A-Z]{3})([A-Z]{3})=X$/))) return pack(symbol, 'ECB rates', await frankfurter(m[1], m[2]), iv, { type: 'CURRENCY' });
  const us = US_PROXY[s] || s;   // European stocks → their US listing (priced in USD)
  return pack(symbol, us === s ? 'nasdaq.com' : `nasdaq.com (${us}, USD)`, await nasdaq(us), iv, { currency: 'USD', type: NASDAQ_INDEX[us] ? 'INDEX' : 'EQUITY' });
}

/* ---------- Twelve Data (free key, 8 symbols / minute, 800 / day) ---------- */
const TD_KEY = process.env.TWELVEDATA_KEY || '';
const TD_IV = { '1d': '1day', '60m': '1h', '15m': '15min', '5m': '5min' };
const TD_TTL = { '1d': 20 * 60e3, '60m': 10 * 60e3, '15m': 5 * 60e3, '5m': 2 * 60e3 };
const TD_ETF = { '^GSPC': 'SPY', '^NDX': 'QQQ', '^IXIC': 'QQQ', '^DJI': 'DIA', '^RUT': 'IWM' };
function tdSymbol(sym, iv) {
  const u = sym.toUpperCase(); let m;
  if (u === 'GC=F' || u === 'XAUUSD=X') return { td: 'XAU/USD', label: 'Twelve Data · XAU/USD spot' };
  if (u === 'SI=F') return { td: 'XAG/USD', label: 'Twelve Data · XAG/USD spot' };
  if ((m = u.match(/^([A-Z]{3})([A-Z]{3})=X$/))) return { td: `${m[1]}/${m[2]}`, label: 'Twelve Data' };
  if (iv === '1d') return null;                                   // daily stocks/indices: free backups already work
  if (TD_ETF[u]) return { td: TD_ETF[u], label: `Twelve Data · ${TD_ETF[u]} ETF (tracks the index)` };
  if (/^[A-Z]{1,5}$/.test(u)) return { td: u, label: 'Twelve Data' };
  return null;                                                    // non-US stocks need a paid plan
}
let TD_OFF_UNTIL = 0, TD_MIN = { m: -1, used: 0 };
function tdTake(n) {
  const m = Math.floor(Date.now() / 60e3);
  if (TD_MIN.m !== m) TD_MIN = { m, used: 0 };
  const k = Math.max(0, Math.min(n, 8 - TD_MIN.used)); TD_MIN.used += k; return k;
}
async function twelve(items, iv, out) {
  const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(items.map(x => x.td).join(','))}&interval=${TD_IV[iv]}&outputsize=${iv === '1d' ? 500 : 400}&timezone=UTC&order=asc&apikey=${encodeURIComponent(TD_KEY)}`;
  let j;
  try { j = await get(url, { ms: 9000 }); }
  catch (e) { for (const x of items) out[x.s] = new Error('Twelve Data ' + e.message); return; }
  const per = items.length === 1 && (j.values || j.status === 'error') ? { [items[0].td]: j } : j;
  if (j.status === 'error' && j.code === 429) { const daily = /day/i.test(j.message || ''); TD_OFF_UNTIL = daily ? Date.parse(new Date(Date.now() + 86400e3).toISOString().slice(0, 10)) : (Math.floor(Date.now() / 60e3) + 1) * 60e3; }
  for (const x of items) {
    const r = per[x.td];
    if (!r || r.status === 'error' || !r.values) {
      const msg = (r && r.message) || (j && j.message) || 'no data';
      if (r && r.code === 429) TD_OFF_UNTIL = /day/i.test(msg) ? Date.parse(new Date(Date.now() + 86400e3).toISOString().slice(0, 10)) : (Math.floor(Date.now() / 60e3) + 1) * 60e3;
      out[x.s] = new Error('Twelve Data: ' + msg.slice(0, 120)); continue;
    }
    try {
      const bars = r.values.map(v => [Date.parse(v.datetime.replace(' ', 'T') + (v.datetime.length > 10 ? 'Z' : 'T12:00:00Z')) / 1000, +v.open, +v.high, +v.low, +v.close, +(v.volume || 0)]);
      const d = pack(x.s, x.label, bars, iv, { currency: (r.meta && r.meta.currency) || (r.meta && r.meta.currency_quote) || 'USD', type: /\//.test(x.td) ? 'CURRENCY' : 'EQUITY' });
      CACHE.set(x.s + '|' + iv, { t: Date.now(), d });
      out[x.s] = d;
    } catch (e) { out[x.s] = new Error('Twelve Data: ' + e.message); }
  }
}
// fetch everything the free plan allows this minute; oldest-cached first so all markets rotate in
async function viaTwelve(list, iv, results) {
  const todo = list.map(s => ({ s, ...tdSymbol(s, iv), age: (CACHE.get(s + '|' + iv) || { t: 0 }).t })).sort((a, b) => a.age - b.age);
  const k = Date.now() < TD_OFF_UNTIL ? 0 : tdTake(todo.length);
  const now = todo.slice(0, k), later = todo.slice(k), out = {};
  if (now.length) await twelve(now, iv, out);
  await Promise.all(todo.map(async x => {
    const got = out[x.s];
    if (got && !(got instanceof Error)) { results[x.s] = got; return; }
    const hit = CACHE.get(x.s + '|' + iv);
    try { results[x.s] = await one(x.s, iv, true); return; } catch (e) {}       // Yahoo / free backups
    if (hit) { results[x.s] = { ...hit.d, stale: true }; return; }
    results[x.s] = { error: got ? got.message : 'Queued: the free Twelve Data plan loads 8 markets per minute, this one arrives on the next refresh' };
  }));
}

async function one(symbol, iv, skipCache) {
  const key = symbol + '|' + iv, hit = CACHE.get(key);
  if (!skipCache && hit && Date.now() - hit.t < TTL[iv]) return hit.d;
  let d;
  try { d = await yahoo(symbol, iv); }
  catch (e) {
    try { d = await backup(symbol, iv); }
    catch (e2) { if (hit) return { ...hit.d, stale: true }; throw new Error(`${e.message}; backup: ${e2.message}`); }
  }
  CACHE.set(key, { t: Date.now(), d });
  return d;
}

async function search(q) {
  const a = await yahooAuth();
  let err;
  for (const host of ['query2', 'query1']) {
    try {
      const j = await get(`https://${host}.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&listsCount=0`, { headers: a.cookie ? { Cookie: a.cookie } : {} });
      return (j.quotes || []).filter(x => x.symbol).map(x => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, exchange: x.exchDisp || x.exchange || '', type: x.typeDisp || x.quoteType || '' }));
    } catch (e) { err = e; await sleep(300); }
  }
  throw err;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  try {
    if (q.search) {
      res.setHeader('Cache-Control', 's-maxage=3600');
      return res.status(200).json({ results: await search(String(q.search).slice(0, 40)) });
    }
    const list = [...new Set(String(q.symbols || q.symbol || '').split(',').map(s => s.trim()).filter(Boolean))].slice(0, 30);
    if (!list.length || list.some(s => !SYM.test(s))) return res.status(400).json({ error: 'Use ?symbols=AAPL,MSFT (Yahoo symbols) or ?search=apple' });
    const iv = IV_SEC[q.interval] ? q.interval : '1d';
    const results = {};
    let rest = list;
    if (TD_KEY) {
      const tdList = [];
      for (const s of list) {
        if (!tdSymbol(s, iv)) continue;
        const hit = CACHE.get(s + '|' + iv);
        if (hit && Date.now() - hit.t < TD_TTL[iv]) results[s] = hit.d; else tdList.push(s);
      }
      if (tdList.length) await viaTwelve(tdList, iv, results);
      rest = list.filter(s => !tdSymbol(s, iv));
    }
    // 4 at a time with small gaps, so we don't look like a bot
    for (let i = 0; i < rest.length; i += 4) {
      await Promise.all(rest.slice(i, i + 4).map(async s => {
        try { results[s] = await one(s, iv); }
        catch (e) { results[s] = { error: e.message }; }
      }));
      if (i + 4 < rest.length) await sleep(120);
    }
    res.setHeader('Cache-Control', iv === '1d' ? 's-maxage=120, stale-while-revalidate=600' : 's-maxage=20, stale-while-revalidate=60');
    return res.status(200).json({ ts: Date.now(), results });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
