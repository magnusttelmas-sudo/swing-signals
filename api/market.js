// Vercel serverless function — free tier, no API keys.
//   /api/market?symbols=AAPL,GC=F,^GSPC   → daily bars + live price per symbol
//   /api/market?search=apple               → ticker search
// Sources: Yahoo (browser-style cookie + crumb), then per-asset backups:
//   crypto → Binance data mirror / Coinbase · gold → PAXG · FX → ECB (Frankfurter)
//   US stocks, ETFs, Nasdaq indices → Nasdaq.com

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const SYM = /^[A-Za-z0-9.\-=^]{1,24}$/;
const CACHE = new Map();            // survives between calls while the function is warm
const TTL = 5 * 60e3;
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
function pack(symbol, source, bars, extra = {}) {
  bars = bars.filter(b => b.slice(1, 5).every(Number.isFinite) && b[4] > 0).sort((a, b) => a[0] - b[0]).slice(-520);
  if (bars.length < 2) throw new Error('no bars');
  const last = bars[bars.length - 1];
  return {
    symbol, source, name: symbol, currency: '', exchange: source, type: '', tz: 'UTC',
    price: last[4], priceTime: last[0], prevClose: bars[bars.length - 2][4],
    partial: iso(last[0]) === todayUTC(), bars, ...extra,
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
function normalizeYahoo(r, symbol) {
  const m = r.meta || {}, ts = r.timestamp || [];
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
    if ([o, h, l, c].some(v => v == null || !Number.isFinite(v))) continue;
    bars.push([ts[i], o, Math.max(h, o, c), Math.min(l, o, c), c, (q.volume && q.volume[i]) || 0]);
  }
  if (bars.length < 2) throw new Error('no bars');
  const now = Date.now() / 1000, tp = m.currentTradingPeriod && m.currentTradingPeriod.regular, lastT = bars[bars.length - 1][0];
  const partial = tp && tp.start && tp.end ? now < tp.end && lastT >= tp.start - 6 * 3600 : iso(lastT) === todayUTC();
  return {
    symbol, source: 'yahoo', name: m.longName || m.shortName || symbol,
    currency: m.currency || '', exchange: m.fullExchangeName || m.exchangeName || '', type: m.instrumentType || '', tz: m.exchangeTimezoneName || 'UTC',
    price: Number.isFinite(m.regularMarketPrice) ? m.regularMarketPrice : bars[bars.length - 1][4], priceTime: m.regularMarketTime || lastT,
    prevClose: bars[bars.length - 2][4], partial, bars,
  };
}
let YAHOO_OFF_UNTIL = 0;   // circuit breaker: if Yahoo rate-limits us, use backups for 2 minutes
async function yahoo(symbol) {
  if (Date.now() < YAHOO_OFF_UNTIL) throw new Error('Yahoo rate-limited');
  let err;
  for (let attempt = 0; attempt < 2; attempt++) {
    const a = await yahooAuth(attempt === 1);
    const host = attempt ? 'query1' : 'query2';
    const url = `https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=2y&interval=1d&includePrePost=false${a.crumb ? '&crumb=' + encodeURIComponent(a.crumb) : ''}`;
    try {
      const j = await get(url, { ms: 5000, headers: a.cookie ? { Cookie: a.cookie } : {} });
      const r = j && j.chart && j.chart.result && j.chart.result[0];
      if (!r) { const e = new Error((j && j.chart && j.chart.error && j.chart.error.description) || 'not found'); e.status = 404; throw e; }
      return normalizeYahoo(r, symbol);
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
async function binance(pair, dropWeekends) {
  const parse = j => j.map(k => [k[0] / 1000, +k[1], +k[2], +k[3], +k[4], +k[5]]);
  let bars;
  try { bars = parse(await get(`https://data-api.binance.vision/api/v3/klines?symbol=${pair}&interval=1d&limit=600`)); }
  catch (e) {
    const cb = pair.replace(/USDT$/, '-USD');
    const end = Math.floor(Date.now() / 1000), out = [];
    for (let i = 0; i < 2; i++) {   // Coinbase: max 300 candles per call
      const e2 = end - i * 300 * 86400, s2 = e2 - 300 * 86400;
      const j = await get(`https://api.exchange.coinbase.com/products/${cb}/candles?granularity=86400&start=${new Date(s2 * 1000).toISOString()}&end=${new Date(e2 * 1000).toISOString()}`);
      out.push(...j.map(k => [k[0], +k[3], +k[2], +k[1], +k[4], +k[5]]));
    }
    bars = [...new Map(out.map(b => [b[0], b])).values()];
  }
  if (dropWeekends) bars = bars.filter(b => { const d = new Date(b[0] * 1000).getUTCDay(); return d !== 0 && d !== 6; });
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
async function backup(symbol) {
  const s = symbol.toUpperCase();
  let m;
  if ((m = s.match(/^([A-Z0-9]{2,10})-USD$/))) return pack(symbol, 'crypto exchange', await binance(m[1] + 'USDT'), { currency: 'USD', type: 'CRYPTOCURRENCY' });
  if (s === 'GC=F' || s === 'XAUUSD=X') return pack(symbol, 'PAXG (gold token)', await binance('PAXGUSDT', true), { currency: 'USD', type: 'FUTURE' });
  if ((m = s.match(/^([A-Z]{3})([A-Z]{3})=X$/))) return pack(symbol, 'ECB rates', await frankfurter(m[1], m[2]), { type: 'CURRENCY' });
  const us = US_PROXY[s] || s;   // European stocks → their US listing (priced in USD)
  return pack(symbol, us === s ? 'nasdaq.com' : `nasdaq.com (${us}, USD)`, await nasdaq(us), { currency: 'USD', type: NASDAQ_INDEX[us] ? 'INDEX' : 'EQUITY' });
}

async function one(symbol) {
  const hit = CACHE.get(symbol);
  if (hit && Date.now() - hit.t < TTL) return hit.d;
  let d;
  try { d = await yahoo(symbol); }
  catch (e) {
    try { d = await backup(symbol); }
    catch (e2) { if (hit) return { ...hit.d, stale: true }; throw new Error(`${e.message}; backup: ${e2.message}`); }
  }
  CACHE.set(symbol, { t: Date.now(), d });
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
    const results = {};
    // 4 at a time with small gaps, so we don't look like a bot
    for (let i = 0; i < list.length; i += 4) {
      await Promise.all(list.slice(i, i + 4).map(async s => {
        try { results[s] = await one(s); }
        catch (e) { results[s] = { error: e.message }; }
      }));
      if (i + 4 < list.length) await sleep(120);
    }
    res.setHeader('Cache-Control', 's-maxage=120, stale-while-revalidate=600');
    return res.status(200).json({ ts: Date.now(), results });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
