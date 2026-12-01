// Yahoo Finance chart endpoint (unofficial, no key). Used ONLY as a secondary source:
//  - GC=F (COMEX gold futures) to extend daily history if Twelve Data's spot history is short
//  - DX-Y.NYB (ICE US Dollar Index) for the DXY series
// Yahoo blocks many cloud IPs (incl. Vercel) — it is called from the GitHub Actions research job.
import type { Bar } from "../types";

export async function yahooDaily(symbol: string, fromYear = 2004): Promise<Bar[]> {
  const p1 = Math.floor(Date.UTC(fromYear, 0, 1) / 1000);
  const p2 = Math.floor(Date.now() / 1000);
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?period1=${p1}&period2=${p2}&interval=1d&includePrePost=false`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 aurum-research" }, cache: "no-store" });
  if (!res.ok) throw new Error(`Yahoo ${symbol}: HTTP ${res.status}`);
  const j: any = await res.json();
  const r = j?.chart?.result?.[0];
  if (!r) throw new Error(`Yahoo ${symbol}: empty result`);
  const ts: number[] = r.timestamp ?? [];
  const qd = r.indicators?.quote?.[0] ?? {};
  const out: Bar[] = [];
  for (let i = 0; i < ts.length; i++) {
    const o = qd.open?.[i], h = qd.high?.[i], l = qd.low?.[i], c = qd.close?.[i];
    if ([o, h, l, c].some((x) => x == null || !Number.isFinite(x))) continue;
    const d = new Date(ts[i] * 1000);
    const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    out.push({ t, o, h, l, c, v: qd.volume?.[i] ?? null, src: `yahoo:${symbol}` });
  }
  return out;
}
