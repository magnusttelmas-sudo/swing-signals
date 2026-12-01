// Walk-forward optimisation: choose parameters on a rolling TRAIN window, trade them on the
// following unseen TEST window, roll forward, and stitch the out-of-sample trades together.
// Only the stitched out-of-sample results are used to calibrate live signal statistics.
import type { Features } from "../quant/features";
import type { Params, Strategy } from "./strategies";
import { simulate, metrics, breakdown, type Costs, type Trade, type Metrics } from "./engine";
import { mean } from "../quant/stats";

export const WF_WINDOWS: Record<string, { train: number; test: number; minTrades: number }> = {
  "1day": { train: 1260, test: 252, minTrades: 10 },
  "4h": { train: 3000, test: 750, minTrades: 15 },
  "1h": { train: 6000, test: 1500, minTrades: 20 },
  "15min": { train: 8000, test: 2000, minTrades: 20 },
};

export function grid(g: Record<string, number[]>): Params[] {
  let out: Params[] = [{}];
  for (const [k, vs] of Object.entries(g)) out = out.flatMap((p) => vs.map((v) => ({ ...p, [k]: v })));
  return out;
}

/** Objective: t-statistic of net R expectancy (rewards both edge and sample size). */
function score(tr: Trade[], minTrades: number) {
  if (tr.length < minTrades) return -Infinity;
  const rs = tr.map((t) => t.r), m = mean(rs);
  const sd = Math.sqrt(mean(rs.map((r) => (r - m) ** 2))) || 1;
  return (m / sd) * Math.sqrt(rs.length);
}

export function optimise(f: Features, s: Strategy, from: number, to: number, costs: Costs, minTrades: number) {
  let best: { p: Params; sc: number } | null = null;
  for (const p of grid(s.grid)) {
    const sc = score(simulate(f, s, p, { from, to, costs }), minTrades);
    if (sc > (best?.sc ?? -Infinity)) best = { p, sc };
  }
  return best && Number.isFinite(best.sc) ? best : null;
}

export interface WFResult {
  strategy: string; timeframe: string;
  folds: { trainFrom: number; trainTo: number; testFrom: number; testTo: number; params: Params | null; trainScore: number | null; oosTrades: number; oosExpR: number | null }[];
  oosTrades: Trade[]; oos: Metrics | null;
  isBest: { params: Params; metrics: Metrics } | null;
  current: { params: Params; trainScore: number } | null;
  regimes: ReturnType<typeof breakdown>;
  bySide: ReturnType<typeof breakdown>;
  byYear: ReturnType<typeof breakdown>;
  recent: { n: number; expR: number; winRate: number } | null;
  oosFrom: number | null;
}

export function walkForward(f: Features, s: Strategy, costs: Costs, win = WF_WINDOWS[f.tf] ?? WF_WINDOWS["1day"]): WFResult {
  const warm = 210;
  const folds: WFResult["folds"] = [];
  const oosTrades: Trade[] = [];
  let testStart: number | null = null;
  for (let st = warm; st + win.train < f.n; st += win.test) {
    const trainFrom = st, trainTo = st + win.train, testFrom = trainTo, testTo = Math.min(f.n, trainTo + win.test);
    const best = optimise(f, s, trainFrom, trainTo, costs, win.minTrades);
    let tr: Trade[] = [];
    if (best) {
      // a trade from the previous fold may still be open: don't overlap positions
      const lastExit = oosTrades.length ? oosTrades[oosTrades.length - 1].exitIdx : -1;
      tr = simulate(f, s, best.p, { from: Math.max(testFrom, lastExit), to: testTo, costs });
      oosTrades.push(...tr);
    }
    testStart ??= testFrom;
    folds.push({ trainFrom: f.bars[trainFrom].t, trainTo: f.bars[trainTo - 1].t, testFrom: f.bars[testFrom].t, testTo: f.bars[testTo - 1].t,
      params: best?.p ?? null, trainScore: best?.sc ?? null, oosTrades: tr.length, oosExpR: tr.length ? mean(tr.map((t) => t.r)) : null });
  }
  const oos = oosTrades.length && testStart != null ? metrics(oosTrades, f, { from: testStart }) : null;
  // full-sample best (in-sample, optimistic) — shown only to expose overfitting
  const isB = optimise(f, s, warm, f.n, costs, win.minTrades);
  const isBest = isB ? { params: isB.p, metrics: metrics(simulate(f, s, isB.p, { from: warm, costs }), f, { from: warm }) } : null;
  // parameters for LIVE use: optimised on the most recent train window only
  const cur = f.n > win.train + warm ? optimise(f, s, f.n - win.train, f.n, costs, win.minTrades) : null;
  const last30 = oosTrades.slice(-30);
  return {
    strategy: s.id, timeframe: f.tf, folds, oosTrades, oos, isBest,
    current: cur ? { params: cur.p, trainScore: cur.sc } : null,
    regimes: breakdown(oosTrades, (t) => t.regime),
    bySide: breakdown(oosTrades, (t) => (t.side > 0 ? "long" : "short")),
    byYear: breakdown(oosTrades, (t) => String(new Date(t.entryTs).getUTCFullYear())),
    recent: last30.length ? { n: last30.length, expR: mean(last30.map((t) => t.r)), winRate: last30.filter((t) => t.r > 0).length / last30.length } : null,
    oosFrom: testStart != null ? f.bars[testStart].t : null,
  };
}
