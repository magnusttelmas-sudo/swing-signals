import type { Bar, MacroPoint } from "../types";
import { TF_MINUTES, type TF } from "../config";
import * as I from "./indicators";

export interface MacroInput { [seriesId: string]: { points: MacroPoint[]; lagDays: number } }

/** Feature context over a bar series. Every array is causal (index i uses data <= i). */
export class Features {
  readonly n: number;
  readonly c: Float64Array;
  readonly o: Float64Array;
  readonly h: Float64Array;
  readonly l: Float64Array;
  private memo = new Map<string, any>();
  macro: Record<string, Float64Array> = {};

  constructor(readonly bars: Bar[], readonly tf: TF, macro?: MacroInput) {
    this.n = bars.length;
    this.c = Float64Array.from(bars, (b) => b.c);
    this.o = Float64Array.from(bars, (b) => b.o);
    this.h = Float64Array.from(bars, (b) => b.h);
    this.l = Float64Array.from(bars, (b) => b.l);
    if (macro) for (const [id, m] of Object.entries(macro)) this.macro[id] = alignMacro(bars, m.points, m.lagDays);
  }
  private m<T>(k: string, f: () => T): T {
    if (!this.memo.has(k)) this.memo.set(k, f());
    return this.memo.get(k);
  }
  get tfMinutes() { return TF_MINUTES[this.tf]; }
  sma = (n: number) => this.m(`sma${n}`, () => I.sma(this.c, n));
  ema = (n: number) => this.m(`ema${n}`, () => I.ema(this.c, n));
  rsi = (n: number) => this.m(`rsi${n}`, () => I.rsi(this.c, n));
  atr = (n = 14) => this.m(`atr${n}`, () => I.atr(this.bars, n));
  hi = (n: number) => this.m(`hi${n}`, () => I.priorHighest(this.bars, n));
  lo = (n: number) => this.m(`lo${n}`, () => I.priorLowest(this.bars, n));
  get macd() { return this.m("macd", () => I.macd(this.c)); }
  get bb() { return this.m("bb", () => I.bollinger(this.c, 20, 2)); }
  get bbWidthRank() { return this.m("bbwr", () => I.rollingPctRank(this.bb.width, 120)); }
  get adx() { return this.m("adx", () => I.adx(this.bars, 14)); }
  get tr() { return this.m("tr", () => I.trueRange(this.bars)); }
  /** ATR as % of price, percentile-ranked over ~1 year of bars */
  get volRank() {
    return this.m("volRank", () => {
      const a = this.atr(14), rel = new Float64Array(this.n);
      for (let i = 0; i < this.n; i++) rel[i] = a[i] / this.c[i];
      return I.rollingPctRank(rel, Math.min(252, Math.max(50, Math.floor(this.n / 4))));
    });
  }
  trend(i: number): "up" | "down" | "range" {
    const s50 = this.sma(50)[i], s200 = this.sma(200)[i], c = this.c[i];
    if (Number.isNaN(s200)) return "range";
    if (c > s200 && s50 > s200) return "up";
    if (c < s200 && s50 < s200) return "down";
    return "range";
  }
  vol(i: number): "high" | "normal" | "low" {
    const v = this.volRank[i];
    if (Number.isNaN(v)) return "normal";
    return v > 0.8 ? "high" : v < 0.2 ? "low" : "normal";
  }
  regime(i: number) { return `${this.trend(i)}/${this.vol(i)}`; }
  /** n-bar change of a macro series (absolute) */
  macroChange(id: string, n: number) {
    return this.m(`mchg${id}${n}`, () => {
      const s = this.macro[id];
      const out = new Float64Array(this.n).fill(NaN);
      if (!s) return out;
      for (let i = n; i < this.n; i++) out[i] = s[i] - s[i - n];
      return out;
    });
  }
  macroPctChange(id: string, n: number) {
    return this.m(`mpct${id}${n}`, () => {
      const s = this.macro[id];
      const out = new Float64Array(this.n).fill(NaN);
      if (!s) return out;
      for (let i = n; i < this.n; i++) out[i] = (s[i] / s[i - n] - 1) * 100;
      return out;
    });
  }
  /** UTC hour of bar open */
  hour(i: number) { return new Date(this.bars[i].t).getUTCHours(); }
}

/** For each bar, the latest macro value published on or before (bar date − lagDays). */
export function alignMacro(bars: Bar[], pts: MacroPoint[], lagDays: number): Float64Array {
  const out = new Float64Array(bars.length).fill(NaN);
  if (!pts.length) return out;
  const pt = pts.map((p) => Date.parse(p.date + "T00:00:00Z"));
  let j = -1;
  for (let i = 0; i < bars.length; i++) {
    const d = new Date(bars[i].t);
    const cutoff = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - lagDays * 864e5;
    while (j + 1 < pt.length && pt[j + 1] <= cutoff) j++;
    if (j >= 0) out[i] = pts[j].value;
  }
  return out;
}
