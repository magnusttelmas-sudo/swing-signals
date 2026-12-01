// Bar-by-bar simulator.
// - Signal evaluated on CLOSED bar i, entry at OPEN of bar i+1 (no look-ahead).
// - Stop/target checked against each later bar's high/low; if both are touched in the same bar we
//   assume the STOP was hit first (pessimistic). Gaps through the stop fill at the (worse) open.
// - Costs: half the spread + slippage on each side, commission per lot per side.
// - One position at a time.
import type { Features } from "../quant/features";
import type { Params, Strategy } from "./strategies";
import { DEFAULT_COSTS, OZ_PER_LOT } from "../config";
import { mean, std, wilson, tTest } from "../quant/stats";

export interface Costs { spread: number; slippage: number; commissionPerLot: number }
export interface Trade {
  side: 1 | -1;
  signalIdx: number; entryIdx: number; exitIdx: number;
  entryTs: number; exitTs: number;
  entry: number; exit: number; // net-of-cost fill prices
  stopPx: number; targetPx: number; stopDist: number;
  r: number; rGross: number;
  outcome: "target" | "stop" | "time";
  regime: string;
  why?: string[];
}

export function simulate(
  f: Features, strat: Strategy, params: Params,
  opts: { from?: number; to?: number; costs?: Costs; sides?: "both" | "long" | "short"; keepWhy?: boolean } = {},
): Trade[] {
  const costs = opts.costs ?? DEFAULT_COSTS;
  const perSide = costs.spread / 2 + costs.slippage + costs.commissionPerLot / OZ_PER_LOT;
  const from = Math.max(opts.from ?? 0, 1), to = Math.min(opts.to ?? f.n, f.n);
  const trades: Trade[] = [];
  let i = from;
  while (i < to) {
    const e = strat.signal(f, i, params);
    if (!e || i + 1 >= f.n || !(e.stop > 0) || (opts.sides === "long" && e.side < 0) || (opts.sides === "short" && e.side > 0)) { i++; continue; }
    const s = e.side, k0 = i + 1;
    const raw = f.o[k0];
    const stopPx = raw - s * e.stop, tgtPx = raw + s * e.stop * e.tgtR;
    let exitRaw = NaN, exitIdx = -1, outcome: Trade["outcome"] = "time";
    const last = Math.min(f.n - 1, i + e.maxBars);
    for (let j = k0; j <= last; j++) {
      if (j > k0) {
        // gap at the open
        if (s > 0 ? f.o[j] <= stopPx : f.o[j] >= stopPx) { exitRaw = f.o[j]; exitIdx = j; outcome = "stop"; break; }
        if (s > 0 ? f.o[j] >= tgtPx : f.o[j] <= tgtPx) { exitRaw = f.o[j]; exitIdx = j; outcome = "target"; break; }
      }
      const hitStop = s > 0 ? f.l[j] <= stopPx : f.h[j] >= stopPx;
      const hitTgt = s > 0 ? f.h[j] >= tgtPx : f.l[j] <= tgtPx;
      if (hitStop) { exitRaw = stopPx; exitIdx = j; outcome = "stop"; break; }
      if (hitTgt) { exitRaw = tgtPx; exitIdx = j; outcome = "target"; break; }
    }
    if (exitIdx < 0) {
      if (i + e.maxBars > f.n - 1) break; // still open at the end of the data → not counted
      exitIdx = last; exitRaw = f.c[last]; outcome = "time";
    }
    const entry = raw + s * perSide, exit = exitRaw - s * perSide;
    trades.push({
      side: s, signalIdx: i, entryIdx: k0, exitIdx,
      entryTs: f.bars[k0].t, exitTs: f.bars[exitIdx].t,
      entry, exit, stopPx, targetPx: tgtPx, stopDist: e.stop,
      r: (s * (exit - entry)) / e.stop, rGross: (s * (exitRaw - raw)) / e.stop,
      outcome, regime: f.regime(i), why: opts.keepWhy ? e.why : undefined,
    });
    i = exitIdx; // flat again; may re-enter from the exit bar's close
  }
  return trades;
}

export interface Metrics {
  trades: number; wins: number; winRate: number; winLo: number; winHi: number;
  avgWinR: number; avgLossR: number; expectancyR: number; expectancyT: number; profitFactor: number;
  totalReturnPct: number; cagrPct: number; maxDrawdownPct: number; sharpe: number;
  avgBars: number; exposurePct: number; longs: number; shorts: number;
  grossExpectancyR: number; breakevenWinRate: number; years: number;
}

export function metrics(trades: Trade[], f: Features, opts: { riskPct?: number; from?: number; to?: number } = {}): Metrics {
  const risk = (opts.riskPct ?? 1) / 100;
  const rs = trades.map((t) => t.r);
  const wins = rs.filter((r) => r > 0);
  const losses = rs.filter((r) => r <= 0);
  const pos = wins.reduce((a, b) => a + b, 0), neg = -losses.reduce((a, b) => a + b, 0);
  // equity path (fixed-fractional, compounding)
  let eq = 1, peak = 1, mdd = 0;
  const byDay = new Map<number, number>();
  for (const t of trades) {
    eq *= 1 + risk * t.r;
    peak = Math.max(peak, eq);
    mdd = Math.max(mdd, 1 - eq / peak);
    byDay.set(Math.floor(t.exitTs / 864e5), eq);
  }
  const from = opts.from ?? 0, to = Math.min(opts.to ?? f.n, f.n) - 1;
  const t0 = f.bars[Math.max(0, from)]?.t ?? 0, t1 = f.bars[Math.max(0, to)]?.t ?? 0;
  const years = Math.max(1 / 52, (t1 - t0) / (365.25 * 864e5));
  // daily equity series across weekdays for Sharpe
  const d0 = Math.floor(t0 / 864e5), d1 = Math.floor(t1 / 864e5);
  const dr: number[] = [];
  let prev = 1, cur = 1;
  for (let d = d0; d <= d1; d++) {
    const wd = new Date(d * 864e5).getUTCDay();
    if (byDay.has(d)) cur = byDay.get(d)!;
    if (wd === 0 || wd === 6) continue;
    dr.push(cur / prev - 1);
    prev = cur;
  }
  const sd = std(dr);
  const w = wilson(wins.length, rs.length);
  const avgW = mean(wins), avgL = mean(losses);
  const tgtR = trades.length ? mean(trades.map((t) => Math.abs(t.targetPx - (t.stopPx + t.side * t.stopDist)) / t.stopDist)) : NaN;
  const costR = trades.length ? mean(trades.map((t) => t.rGross - t.r)) : 0;
  const barsHeld = trades.reduce((a, t) => a + (t.exitIdx - t.entryIdx + 1), 0);
  return {
    trades: trades.length, wins: wins.length, winRate: w.p, winLo: w.lo, winHi: w.hi,
    avgWinR: avgW, avgLossR: avgL, expectancyR: mean(rs), expectancyT: tTest(rs).t,
    profitFactor: neg > 0 ? pos / neg : pos > 0 ? Infinity : NaN,
    totalReturnPct: (eq - 1) * 100,
    cagrPct: (Math.pow(eq, 1 / years) - 1) * 100,
    maxDrawdownPct: mdd * 100,
    sharpe: sd > 0 ? (mean(dr) / sd) * Math.sqrt(252) : NaN,
    avgBars: trades.length ? barsHeld / trades.length : NaN,
    exposurePct: (barsHeld / Math.max(1, to - from + 1)) * 100,
    longs: trades.filter((t) => t.side > 0).length, shorts: trades.filter((t) => t.side < 0).length,
    grossExpectancyR: mean(trades.map((t) => t.rGross)),
    // win rate needed to break even after costs: p(tgtR − c) = (1 − p)(1 + c)
    breakevenWinRate: Number.isFinite(tgtR) ? (1 + costR) / (1 + tgtR) : NaN,
    years,
  };
}

export function breakdown(trades: Trade[], key: (t: Trade) => string) {
  const g = new Map<string, Trade[]>();
  for (const t of trades) { const k = key(t); if (!g.has(k)) g.set(k, []); g.get(k)!.push(t); }
  return [...g.entries()].map(([k, ts]) => {
    const rs = ts.map((t) => t.r);
    const pos = rs.filter((r) => r > 0).reduce((a, b) => a + b, 0), neg = -rs.filter((r) => r <= 0).reduce((a, b) => a + b, 0);
    return { key: k, trades: ts.length, winRate: rs.filter((r) => r > 0).length / ts.length, expectancyR: mean(rs), profitFactor: neg > 0 ? pos / neg : null, sumR: rs.reduce((a, b) => a + b, 0) };
  }).sort((a, b) => b.trades - a.trades);
}

export function equityCurve(trades: Trade[], riskPct = 1) {
  let eq = 100;
  return trades.map((t) => ({ t: t.exitTs, v: (eq *= 1 + (riskPct / 100) * t.r) }));
}
