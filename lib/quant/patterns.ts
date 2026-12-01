// Pattern discovery & validation.
// For each setup × horizon we measure forward returns (entry = NEXT bar open, so no look-ahead),
// compare with the unconditional return over the same period, and test significance:
//   1. In-sample (first 70%): t-test on excess returns of NON-OVERLAPPING events, BH-FDR across all tests.
//   2. Out-of-sample (last 30%): the effect must have the same sign and be significant one-sided at 10%.
// Anything failing is labelled rejected / failed_oos. Nothing is assumed to work.
import type { Features } from "./features";
import { setupsFor, type Setup } from "./setups";
import { mean, median, tTest, bhAdjust, binomTest, tPValue, wilson } from "./stats";
import type { TF } from "../config";

export const HORIZONS_BY_TF: Record<string, number[]> = {
  "1day": [1, 5, 10, 20],
  "4h": [1, 3, 6],
  "1h": [1, 4, 12],
  "15min": [4, 16],
};

export interface PatternResult {
  key: string; name: string; family: string; timeframe: TF; horizon: number;
  direction: "long" | "short";
  status: "validated" | "promising" | "failed_oos" | "rejected" | "insufficient";
  activeNow: boolean;
  stats: {
    is: SampleStats; oos: SampleStats; q: number; costReturn: number; tradeable: boolean;
    split: number; // timestamp separating IS / OOS
    lastEvent: number | null;
  };
}
export interface SampleStats {
  n: number; meanRet: number; medianRet: number; baseMean: number; excess: number;
  t: number; p: number; hit: number; baseHit: number; hitP: number; hitLo: number; hitHi: number;
}

function fwdReturns(f: Features, h: number) {
  // r[i] = ln(close[i+h] / open[i+1])
  const r = new Float64Array(f.n).fill(NaN);
  for (let i = 0; i + h < f.n; i++) r[i] = Math.log(f.c[i + h] / f.o[i + 1]);
  return r;
}

function sample(ev: Uint8Array, r: Float64Array, from: number, to: number, h: number, sign: 1 | -1, base: { mean: number; hit: number }): SampleStats {
  const xs: number[] = [];
  let last = -Infinity;
  for (let i = from; i < to; i++) {
    if (!ev[i] || Number.isNaN(r[i])) continue;
    if (i - last < h) continue; // de-cluster: non-overlapping holding periods
    xs.push(r[i]);
    last = i;
  }
  const n = xs.length;
  const ex = xs.map((x) => x - base.mean);
  const tt = tTest(ex);
  const wins = xs.filter((x) => (sign > 0 ? x > 0 : x < 0)).length;
  const baseHit = sign > 0 ? base.hit : 1 - base.hit;
  const w = wilson(wins, n);
  return {
    n, meanRet: mean(xs), medianRet: median(xs), baseMean: base.mean, excess: tt.mean,
    t: tt.t, p: tt.p, hit: n ? wins / n : NaN, baseHit, hitP: binomTest(wins, n, baseHit), hitLo: w.lo, hitHi: w.hi,
  };
}

function baseline(r: Float64Array, from: number, to: number) {
  let s = 0, n = 0, up = 0;
  for (let i = from; i < to; i++) if (!Number.isNaN(r[i])) { s += r[i]; n++; if (r[i] > 0) up++; }
  return { mean: n ? s / n : 0, hit: n ? up / n : 0.5 };
}

export function discoverPatterns(f: Features, opts: { split?: number; costPerTrade?: number; minIS?: number; minOOS?: number; fdr?: number; setups?: Setup[] } = {}): PatternResult[] {
  const split = Math.floor(f.n * (opts.split ?? 0.7));
  const minIS = opts.minIS ?? 30, minOOS = opts.minOOS ?? 15, fdr = opts.fdr ?? 0.1;
  const price = f.c[f.n - 1];
  const costReturn = (opts.costPerTrade ?? 0.5) / price; // round-trip cost as a return
  const setups = opts.setups ?? setupsFor(f.tf);
  const hs = HORIZONS_BY_TF[f.tf] ?? [1, 5];
  const rs = new Map(hs.map((h) => [h, fwdReturns(f, h)]));
  const bases = new Map(hs.map((h) => [h, { is: baseline(rs.get(h)!, 0, split), oos: baseline(rs.get(h)!, split, f.n) }]));

  const results: PatternResult[] = [];
  for (const s of setups) {
    let ev: Uint8Array;
    try { ev = s.detect(f); } catch { continue; }
    let lastEvent: number | null = null;
    for (let i = f.n - 1; i >= 0; i--) if (ev[i]) { lastEvent = f.bars[i].t; break; }
    for (const h of hs) {
      const r = rs.get(h)!, b = bases.get(h)!;
      const isS0 = sample(ev, r, 0, split, h, 1, b.is);
      const sign: 1 | -1 = isS0.excess >= 0 ? 1 : -1;
      const isS = sign === 1 ? isS0 : sample(ev, r, 0, split, h, -1, b.is);
      const oos = sample(ev, r, split, f.n, h, sign, b.oos);
      results.push({
        key: s.key, name: s.name, family: s.family, timeframe: f.tf, horizon: h,
        direction: sign > 0 ? "long" : "short",
        status: "rejected", activeNow: !!ev[f.n - 1],
        stats: { is: isS, oos, q: 1, costReturn, tradeable: false, split: f.bars[split]?.t ?? 0, lastEvent },
      });
    }
  }
  // Multiple-testing control across every IS test run on this timeframe
  const testable = results.filter((r) => r.stats.is.n >= minIS);
  const qs = bhAdjust(testable.map((r) => r.stats.is.p));
  testable.forEach((r, k) => (r.stats.q = qs[k]));
  for (const r of results) {
    const { is, oos } = r.stats;
    if (is.n < minIS) { r.status = "insufficient"; continue; }
    if (r.stats.q > fdr) { r.status = "rejected"; continue; }
    if (oos.n < minOOS) { r.status = "promising"; continue; }
    const sameSign = Math.sign(oos.excess) === Math.sign(is.excess);
    const oneSidedP = sameSign ? tPValue(oos.t, oos.n - 1) / 2 : 1;
    r.status = sameSign && oneSidedP <= 0.1 ? "validated" : "failed_oos";
    const edge = Math.abs(r.direction === "long" ? oos.meanRet : -oos.meanRet);
    r.stats.tradeable = r.status === "validated" && edge > costReturn;
  }
  return results;
}
