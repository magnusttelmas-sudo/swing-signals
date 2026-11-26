// Vercel serverless function — free tier, no API keys.
//   /api/market?symbols=AAPL,GC=F,^GSPC   → daily bars + live price per symbol
//   /api/market?search=apple               → ticker search
// Data: Yahoo Finance public chart endpoint, Stooq daily CSV as fallback.

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const SYM = /^[A-Za-z0-9.\-=^]{1,24}$/;

async function get(url, as = 'json', ms = 8000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json,text/csv,text/plain,*/*' }, signal: c.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return as === 'json' ? await r.json() : await r.text();
  } finally { clearTimeout(t); }
}

function normalizeYahoo(r, symbol) {
  const m = r.meta || {};
  const ts = r.timestamp || [];
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const bars = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open && q.open[i], h = q.high && q.high[i], l = q.low && q.low[i], c = q.close && q.close[i];
    if ([o, h, l, c].some(v => v == null || !Number.isFinite(v))) continue;
    bars.push([ts[i], o, Math.max(h, o, c), Math.min(l, o, c), c, (q.volume && q.volume[i]) || 0]);
  }
  if (bars.length < 2) throw new Error('no bars');
  const now = Date.now() / 1000;
  const tp = m.currentTradingPeriod && m.currentTradingPeriod.regular;
  const lastT = bars[bars.length - 1][0];
  let partial;
  if (tp && tp.start && tp.end) partial = now < tp.end && lastT >= tp.start - 6 * 3600;
  else partial = new Date(lastT * 1000).toISOString().slice(0, 10) === new Date().toISOString().slice(0, 10);
  const price = Number.isFinite(m.regularMarketPrice) ? m.regularMarketPrice : bars[bars.length - 1][4];
  return {
    symbol, source: 'yahoo',
    name: m.longName || m.shortName || symbol,
    currency: m.currency || '', exchange: m.fullExchangeName || m.exchangeName || '',
    type: m.instrumentType || '', tz: m.exchangeTimezoneName || 'UTC',
    price, priceTime: m.regularMarketTime || lastT,
    prevClose: bars[bars.length - 2][4],
    partial, bars,
  };
}

async function yahoo(symbol, range) {
  let err;
  for (const host of ['query1', 'query2']) {
    try {
      const j = await get(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=${range}&interval=1d&includePrePost=false`);
      const r = j && j.chart && j.chart.result && j.chart.result[0];
      if (!r) throw new Error((j && j.chart && j.chart.error && j.chart.error.description) || 'not found');
      return normalizeYahoo(r, symbol);
    } catch (e) { err = e; }
  }
  throw err;
}

const STOOQ_MAP = { 'GC=F': 'xauusd', 'SI=F': 'xagusd', '^GSPC': '^spx', '^NDX': '^ndx', '^DJI': '^dji', '^GDAXI': '^dax', '^FTSE': '^ukx', '^FCHI': '^cac', 'BTC-USD': 'btcusd', 'ETH-USD': 'ethusd' };
function stooqSymbol(s) {
  if (STOOQ_MAP[s]) return STOOQ_MAP[s];
  if (/=X$/i.test(s)) return s.slice(0, -2).toLowerCase();
  const m = s.match(/^([A-Z0-9\-]+)\.(DE|L|PA|AS|MI|MC|SW|BR)$/i);
  if (m) return m[1].toLowerCase() + '.' + ({ DE: 'de', L: 'uk', PA: 'fr', AS: 'nl', MI: 'it', MC: 'es', SW: 'ch', BR: 'be' }[m[2].toUpperCase()]);
  if (/^[A-Z][A-Z.\-]*$/i.test(s)) return s.toLowerCase().replace(/\./g, '-') + '.us';
  return null;
}
async function stooq(symbol) {
  const ss = stooqSymbol(symbol);
  if (!ss) throw new Error('no fallback');
  const txt = await get(`https://stooq.com/q/d/l/?s=${encodeURIComponent(ss)}&i=d`, 'text');
  if (!/^Date,Open,High,Low,Close/i.test(txt)) throw new Error('stooq: ' + txt.slice(0, 40).replace(/\s+/g, ' '));
  const bars = txt.trim().split(/\r?\n/).slice(1).map(l => l.split(',')).map(f => [Date.parse(f[0] + 'T12:00:00Z') / 1000, +f[1], +f[2], +f[3], +f[4], +(f[5] || 0)])
    .filter(b => b.slice(1, 5).every(Number.isFinite)).slice(-520);
  if (bars.length < 2) throw new Error('stooq: no rows');
  const last = bars[bars.length - 1];
  const today = new Date().toISOString().slice(0, 10);
  return {
    symbol, source: 'stooq', name: symbol, currency: '', exchange: 'Stooq', type: '', tz: 'UTC',
    price: last[4], priceTime: last[0], prevClose: bars[bars.length - 2][4],
    partial: new Date(last[0] * 1000).toISOString().slice(0, 10) === today, bars,
  };
}

async function search(q) {
  let err;
  for (const host of ['query2', 'query1']) {
    try {
      const j = await get(`https://${host}.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=8&newsCount=0&listsCount=0`);
      return (j.quotes || []).filter(x => x.symbol).map(x => ({ symbol: x.symbol, name: x.longname || x.shortname || x.symbol, exchange: x.exchDisp || x.exchange || '', type: x.typeDisp || x.quoteType || '' }));
    } catch (e) { err = e; }
  }
  throw err;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const q = req.query || {};
  try {
    if (q.search) {
      const term = String(q.search).slice(0, 40);
      res.setHeader('Cache-Control', 's-maxage=3600');
      return res.status(200).json({ results: await search(term) });
    }
    const list = String(q.symbols || q.symbol || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 30);
    if (!list.length || list.some(s => !SYM.test(s))) return res.status(400).json({ error: 'Use ?symbols=AAPL,MSFT (Yahoo symbols) or ?search=apple' });
    const range = ['1y', '2y', '5y'].includes(q.range) ? q.range : '2y';
    const results = {};
    await Promise.all(list.map(async s => {
      try { results[s] = await yahoo(s, range); }
      catch (e) {
        try { results[s] = await stooq(s); }
        catch (e2) { results[s] = { error: `Yahoo: ${e.message} · Stooq: ${e2.message}` }; }
      }
    }));
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
    return res.status(200).json({ ts: Date.now(), results });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
