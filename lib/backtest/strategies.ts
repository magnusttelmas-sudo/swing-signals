// Rule-based strategies. signal(f, i, p) may only read data at indices <= i.
// Entries execute at the NEXT bar's open; stops/targets are ATR-based (volatility-adjusted).
import type { Features } from "../quant/features";
import type { TF } from "../config";

export interface Entry {
  side: 1 | -1;
  stop: number;      // stop distance in price units
  tgtR: number;      // target as a multiple of stop distance
  maxBars: number;   // time stop
  why: string[];     // human-readable reasons (indicator readings)
  invalidation: string[];
}
export type Params = Record<string, number>;
export interface Strategy {
  id: string;
  name: string;
  description: string;
  tfs: TF[];
  grid: Record<string, number[]>;
  defaults: Params;
  needsMacro?: boolean;
  signal: (f: Features, i: number, p: Params) => Entry | null;
}

export const MAX_BARS: Record<string, number> = { "15min": 32, "1h": 24, "4h": 18, "1day": 20, "5min": 48 };
const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "n/a");

const INTRA: TF[] = ["15min", "1h", "4h", "1day"];

export const STRATEGIES: Strategy[] = [
  {
    id: "trend_pullback",
    name: "Trend pullback",
    description: "Trade in the direction of the SMA50/SMA200 trend after RSI(14) pulls back and turns up (down).",
    tfs: INTRA,
    grid: { rsiTh: [35, 40, 45], stopAtr: [1.5, 2, 2.5], tgtR: [1.5, 2, 3] },
    defaults: { rsiTh: 40, stopAtr: 2, tgtR: 2 },
    signal(f, i, p) {
      const r = f.rsi(14), a = f.atr(14)[i];
      if (!Number.isFinite(a) || i < 201) return null;
      const t = f.trend(i);
      if (t === "up" && r[i - 1] < p.rsiTh && r[i] >= p.rsiTh)
        return { side: 1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Uptrend: close ${fx(f.c[i])} > SMA200 ${fx(f.sma(200)[i])}, SMA50 > SMA200`, `RSI(14) turned up through ${p.rsiTh} (${fx(r[i], 1)})`],
          invalidation: [`Close below SMA200 (${fx(f.sma(200)[i])})`, `RSI(14) back below ${p.rsiTh - 10}`] };
      if (t === "down" && r[i - 1] > 100 - p.rsiTh && r[i] <= 100 - p.rsiTh)
        return { side: -1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Downtrend: close ${fx(f.c[i])} < SMA200 ${fx(f.sma(200)[i])}, SMA50 < SMA200`, `RSI(14) turned down through ${100 - p.rsiTh} (${fx(r[i], 1)})`],
          invalidation: [`Close above SMA200 (${fx(f.sma(200)[i])})`, `RSI(14) back above ${110 - p.rsiTh}`] };
      return null;
    },
  },
  {
    id: "donchian_breakout",
    name: "Donchian breakout",
    description: "Enter when price closes beyond the highest high / lowest low of the previous N bars.",
    tfs: INTRA,
    grid: { n: [20, 40, 55], stopAtr: [2, 3], tgtR: [2, 3] },
    defaults: { n: 20, stopAtr: 2, tgtR: 2 },
    signal(f, i, p) {
      const a = f.atr(14)[i], hi = f.hi(p.n)[i], lo = f.lo(p.n)[i];
      if (!Number.isFinite(a) || !Number.isFinite(hi)) return null;
      const hiP = f.hi(p.n)[i - 1], loP = f.lo(p.n)[i - 1];
      if (f.c[i] > hi && f.c[i - 1] <= hiP)
        return { side: 1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Close ${fx(f.c[i])} broke above ${p.n}-bar high ${fx(hi)}`, `ATR(14) ${fx(a)}`],
          invalidation: [`Close back below breakout level ${fx(hi)} (failed breakout)`] };
      if (f.c[i] < lo && f.c[i - 1] >= loP)
        return { side: -1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Close ${fx(f.c[i])} broke below ${p.n}-bar low ${fx(lo)}`, `ATR(14) ${fx(a)}`],
          invalidation: [`Close back above breakdown level ${fx(lo)} (failed breakdown)`] };
      return null;
    },
  },
  {
    id: "rsi2_reversion",
    name: "RSI(2) mean reversion",
    description: "Buy short-term oversold dips inside an uptrend (sell overbought rallies in a downtrend).",
    tfs: INTRA,
    grid: { th: [5, 10, 15], stopAtr: [1.5, 2.5], tgtR: [1, 1.5] },
    defaults: { th: 10, stopAtr: 2, tgtR: 1 },
    signal(f, i, p) {
      const r2 = f.rsi(2)[i], a = f.atr(14)[i], s200 = f.sma(200)[i];
      if (!Number.isFinite(a) || !Number.isFinite(s200)) return null;
      const mb = Math.max(3, Math.round((MAX_BARS[f.tf] ?? 20) / 3));
      if (f.c[i] > s200 && r2 < p.th)
        return { side: 1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: mb,
          why: [`RSI(2) ${fx(r2, 1)} < ${p.th} (short-term oversold)`, `Above SMA200 ${fx(s200)}`],
          invalidation: [`Close below SMA200 (${fx(s200)})`] };
      if (f.c[i] < s200 && r2 > 100 - p.th)
        return { side: -1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: mb,
          why: [`RSI(2) ${fx(r2, 1)} > ${100 - p.th} (short-term overbought)`, `Below SMA200 ${fx(s200)}`],
          invalidation: [`Close above SMA200 (${fx(s200)})`] };
      return null;
    },
  },
  {
    id: "bb_squeeze",
    name: "Volatility squeeze breakout",
    description: "After Bollinger bandwidth hits a 120-bar low percentile, trade the close outside the bands.",
    tfs: INTRA,
    grid: { pct: [0.1, 0.2], stopAtr: [1.5, 2], tgtR: [2, 3] },
    defaults: { pct: 0.15, stopAtr: 1.5, tgtR: 2 },
    signal(f, i, p) {
      const a = f.atr(14)[i], w = f.bbWidthRank[i - 1], bb = f.bb;
      if (!Number.isFinite(a) || !Number.isFinite(w) || w >= p.pct) return null;
      if (f.c[i] > bb.upper[i])
        return { side: 1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Bandwidth in bottom ${p.pct * 100}% of last 120 bars (squeeze)`, `Close ${fx(f.c[i])} above upper band ${fx(bb.upper[i])}`],
          invalidation: [`Close back inside the bands below ${fx(bb.mid[i])}`] };
      if (f.c[i] < bb.lower[i])
        return { side: -1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Bandwidth in bottom ${p.pct * 100}% of last 120 bars (squeeze)`, `Close ${fx(f.c[i])} below lower band ${fx(bb.lower[i])}`],
          invalidation: [`Close back inside the bands above ${fx(bb.mid[i])}`] };
      return null;
    },
  },
  {
    id: "false_breakout",
    name: "False-breakout reversal",
    description: "Fade a poke beyond the N-bar extreme that closes back inside the range in the opposite half of the bar.",
    tfs: INTRA,
    grid: { n: [10, 20], stopAtr: [1, 1.5, 2], tgtR: [1.5, 2] },
    defaults: { n: 20, stopAtr: 1.5, tgtR: 1.5 },
    signal(f, i, p) {
      const a = f.atr(14)[i], hi = f.hi(p.n)[i], lo = f.lo(p.n)[i];
      if (!Number.isFinite(a) || !Number.isFinite(hi)) return null;
      const mid = (f.h[i] + f.l[i]) / 2;
      if (f.h[i] > hi && f.c[i] < hi && f.c[i] < mid) {
        const stop = Math.max(p.stopAtr * a, f.h[i] - f.c[i] + 0.1 * a);
        return { side: -1, stop, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`High ${fx(f.h[i])} poked above ${p.n}-bar high ${fx(hi)} but closed back below at ${fx(f.c[i])}`],
          invalidation: [`Trade above the rejection high ${fx(f.h[i])}`] };
      }
      if (f.l[i] < lo && f.c[i] > lo && f.c[i] > mid) {
        const stop = Math.max(p.stopAtr * a, f.c[i] - f.l[i] + 0.1 * a);
        return { side: 1, stop, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`Low ${fx(f.l[i])} poked below ${p.n}-bar low ${fx(lo)} but closed back above at ${fx(f.c[i])}`],
          invalidation: [`Trade below the rejection low ${fx(f.l[i])}`] };
      }
      return null;
    },
  },
  {
    id: "ema_cross",
    name: "EMA crossover (benchmark)",
    description: "Classic fast/slow EMA crossover. Included mainly as a benchmark.",
    tfs: INTRA,
    grid: { fast: [10, 20], slow: [50, 100], stopAtr: [2, 3], tgtR: [2, 3] },
    defaults: { fast: 20, slow: 50, stopAtr: 2, tgtR: 2 },
    signal(f, i, p) {
      const ef = f.ema(p.fast), es = f.ema(p.slow), a = f.atr(14)[i];
      if (!Number.isFinite(es[i - 1]) || !Number.isFinite(a)) return null;
      if (ef[i - 1] <= es[i - 1] && ef[i] > es[i])
        return { side: 1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`EMA${p.fast} crossed above EMA${p.slow}`], invalidation: [`EMA${p.fast} crosses back below EMA${p.slow}`] };
      if (ef[i - 1] >= es[i - 1] && ef[i] < es[i])
        return { side: -1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 20,
          why: [`EMA${p.fast} crossed below EMA${p.slow}`], invalidation: [`EMA${p.fast} crosses back above EMA${p.slow}`] };
      return null;
    },
  },
  {
    id: "macro_tailwind",
    name: "Macro tailwind (real yields + USD)",
    description: "Long when 20-day real yields and the dollar are both falling and price is above SMA50; short on the mirror image. Macro data lagged 1 day.",
    tfs: ["1day"],
    needsMacro: true,
    grid: { ryTh: [0.1, 0.2], stopAtr: [2, 3], tgtR: [2, 3] },
    defaults: { ryTh: 0.1, stopAtr: 2, tgtR: 2 },
    signal(f, i, p) {
      const ry = f.macroChange("DFII10", 20), usd = f.macroPctChange("DTWEXBGS", 20), a = f.atr(14)[i], s50 = f.sma(50)[i];
      if (!Number.isFinite(ry[i]) || !Number.isFinite(usd[i]) || !Number.isFinite(a)) return null;
      const bull = (k: number) => ry[k] < -p.ryTh && usd[k] < 0 && f.c[k] > f.sma(50)[k];
      const bear = (k: number) => ry[k] > p.ryTh && usd[k] > 0 && f.c[k] < f.sma(50)[k];
      if (bull(i) && !bull(i - 1))
        return { side: 1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: 20,
          why: [`10Y real yield ${fx(ry[i] * 100, 0)}bp over 20d`, `Broad USD ${fx(usd[i], 2)}% over 20d`, `Close above SMA50 ${fx(s50)}`],
          invalidation: ["Real yields reverse higher (20d change > 0)", `Close below SMA50 (${fx(s50)})`] };
      if (bear(i) && !bear(i - 1))
        return { side: -1, stop: p.stopAtr * a, tgtR: p.tgtR, maxBars: 20,
          why: [`10Y real yield +${fx(ry[i] * 100, 0)}bp over 20d`, `Broad USD +${fx(usd[i], 2)}% over 20d`, `Close below SMA50 ${fx(s50)}`],
          invalidation: ["Real yields reverse lower (20d change < 0)", `Close above SMA50 (${fx(s50)})`] };
      return null;
    },
  },
  {
    id: "session_breakout",
    name: "London breakout of Asian range",
    description: "Trade the first 07:00–10:00 UTC close beyond the 00:00–07:00 UTC range; stop at the range midpoint.",
    tfs: ["15min", "1h"],
    grid: { tgtR: [1, 1.5, 2], minRangeAtr: [0.5, 1] },
    defaults: { tgtR: 1.5, minRangeAtr: 0.5 },
    signal(f, i, p) {
      const hr = f.hour(i);
      if (hr < 7 || hr >= 10) return null;
      const day = Math.floor(f.bars[i].t / 864e5);
      // 1) Asian range from today's bars before 07:00 UTC
      let hi = -Infinity, lo = Infinity, j0 = i;
      while (j0 > 0 && Math.floor(f.bars[j0 - 1].t / 864e5) === day) j0--;
      for (let j = j0; j < i; j++) if (f.hour(j) < 7) { hi = Math.max(hi, f.h[j]); lo = Math.min(lo, f.l[j]); }
      if (!Number.isFinite(hi)) return null;
      // 2) only the FIRST London close outside the range counts
      for (let j = j0; j < i; j++) if (f.hour(j) >= 7 && (f.c[j] > hi || f.c[j] < lo)) return null;
      const a = f.atr(14)[i];
      const range = hi - lo, mid = (hi + lo) / 2;
      if (!Number.isFinite(a) || range < p.minRangeAtr * a) return null;
      if (f.c[i] > hi) return { side: 1, stop: Math.max(f.c[i] - mid, 0.5 * a), tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 24,
        why: [`Close ${fx(f.c[i])} above Asian high ${fx(hi)} during London open`, `Asian range ${fx(range)} (${fx(range / a, 1)}× ATR)`],
        invalidation: [`Close back below Asian range midpoint ${fx(mid)}`] };
      if (f.c[i] < lo) return { side: -1, stop: Math.max(mid - f.c[i], 0.5 * a), tgtR: p.tgtR, maxBars: MAX_BARS[f.tf] ?? 24,
        why: [`Close ${fx(f.c[i])} below Asian low ${fx(lo)} during London open`, `Asian range ${fx(range)} (${fx(range / a, 1)}× ATR)`],
        invalidation: [`Close back above Asian range midpoint ${fx(mid)}`] };
      return null;
    },
  },
];

export const strategyById = (id: string) => STRATEGIES.find((s) => s.id === id);
