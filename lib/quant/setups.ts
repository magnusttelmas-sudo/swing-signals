// Library of candidate patterns ("setups"). Each detector marks bar i using only data <= i.
// Whether a setup has ANY predictive value is decided later by lib/quant/patterns.ts — most will be rejected.
import type { Features } from "./features";
import { pivots, levelsAt } from "./levels";
import type { TF } from "../config";

export interface Setup {
  key: string;
  name: string;
  family: string; // momentum | trend | breakout | reversal | volatility | seasonal | macro | levels | chart | session
  tfs: TF[] | "all";
  detect: (f: Features) => Uint8Array;
}

const INTRA: TF[] = ["15min", "1h", "4h"];
const ALL = "all" as const;

function mk(f: Features, cond: (i: number) => boolean, from = 1) {
  const out = new Uint8Array(f.n);
  for (let i = from; i < f.n; i++) if (cond(i)) out[i] = 1;
  return out;
}
const cross = (a: Float64Array, b: Float64Array | number, i: number, up: boolean) => {
  const bi = typeof b === "number" ? b : b[i], bp = typeof b === "number" ? b : b[i - 1];
  return up ? a[i - 1] <= bp && a[i] > bi : a[i - 1] >= bp && a[i] < bi;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const SETUPS: Setup[] = [
  // ---------- momentum / oscillators
  { key: "rsi14_lt30", name: "RSI(14) below 30 (oversold)", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => f.rsi(14)[i] < 30 && f.rsi(14)[i - 1] >= 30) },
  { key: "rsi14_gt70", name: "RSI(14) above 70 (overbought)", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => f.rsi(14)[i] > 70 && f.rsi(14)[i - 1] <= 70) },
  { key: "rsi2_lt10", name: "RSI(2) below 10", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => f.rsi(2)[i] < 10) },
  { key: "rsi2_gt90", name: "RSI(2) above 90", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => f.rsi(2)[i] > 90) },
  { key: "macd_up", name: "MACD crosses above signal", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => cross(f.macd.line, f.macd.signal, i, true)) },
  { key: "macd_dn", name: "MACD crosses below signal", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => cross(f.macd.line, f.macd.signal, i, false)) },
  { key: "up3", name: "3 consecutive higher closes", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] > f.c[i - 1] && f.c[i - 1] > f.c[i - 2] && f.c[i - 2] > f.c[i - 3], 3) },
  { key: "dn3", name: "3 consecutive lower closes", family: "momentum", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] < f.c[i - 1] && f.c[i - 1] < f.c[i - 2] && f.c[i - 2] < f.c[i - 3], 3) },
  // ---------- trend
  { key: "golden_cross", name: "SMA50 crosses above SMA200", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => cross(f.sma(50), f.sma(200), i, true)) },
  { key: "death_cross", name: "SMA50 crosses below SMA200", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => cross(f.sma(50), f.sma(200), i, false)) },
  { key: "cross_up_sma50", name: "Close crosses above SMA50", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => cross(f.c, f.sma(50), i, true)) },
  { key: "cross_dn_sma50", name: "Close crosses below SMA50", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => cross(f.c, f.sma(50), i, false)) },
  { key: "pullback_uptrend", name: "Pullback in uptrend (RSI14<40, above SMA200)", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => f.trend(i) === "up" && f.rsi(14)[i] < 40 && f.rsi(14)[i - 1] >= 40) },
  { key: "rally_downtrend", name: "Rally in downtrend (RSI14>60, below SMA200)", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => f.trend(i) === "down" && f.rsi(14)[i] > 60 && f.rsi(14)[i - 1] <= 60) },
  { key: "strong_trend_adx", name: "ADX rises above 25 with price above SMA50", family: "trend", tfs: ALL, detect: (f) => mk(f, (i) => f.adx[i] > 25 && f.adx[i - 1] <= 25 && f.c[i] > f.sma(50)[i]) },
  // ---------- breakouts / false breakouts
  { key: "brk20_up", name: "Close above prior 20-bar high (breakout)", family: "breakout", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] > f.hi(20)[i] && f.c[i - 1] <= f.hi(20)[i - 1]) },
  { key: "brk20_dn", name: "Close below prior 20-bar low (breakdown)", family: "breakout", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] < f.lo(20)[i] && f.c[i - 1] >= f.lo(20)[i - 1]) },
  { key: "brk55_up", name: "Close above prior 55-bar high", family: "breakout", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] > f.hi(55)[i] && f.c[i - 1] <= f.hi(55)[i - 1]) },
  { key: "brk55_dn", name: "Close below prior 55-bar low", family: "breakout", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] < f.lo(55)[i] && f.c[i - 1] >= f.lo(55)[i - 1]) },
  { key: "fake_up", name: "False breakout above 20-bar high (closes back inside)", family: "reversal", tfs: ALL, detect: (f) => mk(f, (i) => f.h[i] > f.hi(20)[i] && f.c[i] < f.hi(20)[i] && f.c[i] < (f.h[i] + f.l[i]) / 2) },
  { key: "fake_dn", name: "False breakdown below 20-bar low (closes back inside)", family: "reversal", tfs: ALL, detect: (f) => mk(f, (i) => f.l[i] < f.lo(20)[i] && f.c[i] > f.lo(20)[i] && f.c[i] > (f.h[i] + f.l[i]) / 2) },
  // ---------- volatility
  { key: "bb_up", name: "Close above upper Bollinger band", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] > f.bb.upper[i] && f.c[i - 1] <= f.bb.upper[i - 1]) },
  { key: "bb_dn", name: "Close below lower Bollinger band", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.c[i] < f.bb.lower[i] && f.c[i - 1] >= f.bb.lower[i - 1]) },
  { key: "squeeze_up", name: "Bollinger squeeze released upward", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.bbWidthRank[i - 1] < 0.15 && f.c[i] > f.bb.upper[i]) },
  { key: "squeeze_dn", name: "Bollinger squeeze released downward", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.bbWidthRank[i - 1] < 0.15 && f.c[i] < f.bb.lower[i]) },
  { key: "range_exp_up", name: "Range expansion bar (TR > 2×ATR), up close", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.tr[i] > 2 * f.atr(14)[i - 1] && f.c[i] > f.o[i]) },
  { key: "range_exp_dn", name: "Range expansion bar (TR > 2×ATR), down close", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.tr[i] > 2 * f.atr(14)[i - 1] && f.c[i] < f.o[i]) },
  { key: "vol_high", name: "Volatility regime turns high (ATR% > 80th pct)", family: "volatility", tfs: ALL, detect: (f) => mk(f, (i) => f.volRank[i] > 0.8 && f.volRank[i - 1] <= 0.8) },
  // ---------- support / resistance & chart patterns
  { key: "at_support", name: "Bounce at clustered support (≥2 touches)", family: "levels", tfs: ALL, detect: (f) => levelTouch(f, "support") },
  { key: "at_resistance", name: "Rejection at clustered resistance (≥2 touches)", family: "levels", tfs: ALL, detect: (f) => levelTouch(f, "resistance") },
  { key: "double_bottom", name: "Double bottom confirmed (neckline break)", family: "chart", tfs: ALL, detect: (f) => doubleTB(f, "bottom") },
  { key: "double_top", name: "Double top confirmed (neckline break)", family: "chart", tfs: ALL, detect: (f) => doubleTB(f, "top") },
  // ---------- gaps
  { key: "gap_up", name: "Gap up > 0.5 ATR", family: "volatility", tfs: ["1day", "4h"], detect: (f) => mk(f, (i) => f.o[i] - f.c[i - 1] > 0.5 * f.atr(14)[i - 1]) },
  { key: "gap_dn", name: "Gap down > 0.5 ATR", family: "volatility", tfs: ["1day", "4h"], detect: (f) => mk(f, (i) => f.c[i - 1] - f.o[i] > 0.5 * f.atr(14)[i - 1]) },
  // ---------- seasonal / calendar (daily)
  ...MONTHS.map((m, k): Setup => ({
    key: `month_${k + 1}`, name: `Calendar month: ${m}`, family: "seasonal", tfs: ["1day"],
    detect: (f) => mk(f, (i) => new Date(f.bars[i].t).getUTCMonth() === k && (i === 0 || new Date(f.bars[i - 1].t).getUTCMonth() !== k), 1),
  })),
  // Calendar facts are known in advance, so flagging bar i because the NEXT weekday is d is not look-ahead.
  ...[1, 2, 3, 4, 5].map((d): Setup => ({
    key: `dow_${d}`, name: `Day of week: ${DOW[d]}`, family: "seasonal", tfs: ["1day"],
    detect: (f) => mk(f, (i) => nextWeekday(f.bars[i].t).getUTCDay() === d, 0),
  })),
  { key: "turn_of_month", name: "Turn of month (enter last trading day)", family: "seasonal", tfs: ["1day"],
    detect: (f) => mk(f, (i) => nextWeekday(f.bars[i].t).getUTCMonth() !== new Date(f.bars[i].t).getUTCMonth(), 0) },
  // ---------- intraday sessions (UTC)
  ...[0, 7, 12, 13, 14, 20].map((h): Setup => ({
    key: `hour_${h}`, name: `Session hour ${String(h).padStart(2, "0")}:00 UTC`, family: "session", tfs: ["1h"],
    detect: (f) => mk(f, (i) => (f.hour(i) + 1) % 24 === h, 0), // flagged on the bar BEFORE hour h → next bar is hour h
  })),
  { key: "asia_brk_up", name: "London breaks above Asian range", family: "session", tfs: ["15min", "1h"], detect: (f) => asiaBreak(f, true) },
  { key: "asia_brk_dn", name: "London breaks below Asian range", family: "session", tfs: ["15min", "1h"], detect: (f) => asiaBreak(f, false) },
  // ---------- macro (daily, requires FRED data; values lagged one day to avoid look-ahead)
  { key: "ry_fall", name: "10Y real yield down >15bp over 20 days", family: "macro", tfs: ["1day"], detect: (f) => mk(f, (i) => f.macroChange("DFII10", 20)[i] < -0.15 && !(f.macroChange("DFII10", 20)[i - 1] < -0.15)) },
  { key: "ry_rise", name: "10Y real yield up >15bp over 20 days", family: "macro", tfs: ["1day"], detect: (f) => mk(f, (i) => f.macroChange("DFII10", 20)[i] > 0.15 && !(f.macroChange("DFII10", 20)[i - 1] > 0.15)) },
  { key: "usd_fall", name: "Broad USD down >1.5% over 20 days", family: "macro", tfs: ["1day"], detect: (f) => mk(f, (i) => f.macroPctChange("DTWEXBGS", 20)[i] < -1.5 && !(f.macroPctChange("DTWEXBGS", 20)[i - 1] < -1.5)) },
  { key: "usd_rise", name: "Broad USD up >1.5% over 20 days", family: "macro", tfs: ["1day"], detect: (f) => mk(f, (i) => f.macroPctChange("DTWEXBGS", 20)[i] > 1.5 && !(f.macroPctChange("DTWEXBGS", 20)[i - 1] > 1.5)) },
  { key: "bei_rise", name: "Breakeven inflation up >15bp over 20 days", family: "macro", tfs: ["1day"], detect: (f) => mk(f, (i) => f.macroChange("T10YIE", 20)[i] > 0.15 && !(f.macroChange("T10YIE", 20)[i - 1] > 0.15)) },
  { key: "vix_spike", name: "VIX above 30", family: "macro", tfs: ["1day"], detect: (f) => mk(f, (i) => f.macro.VIXCLS?.[i] > 30 && !(f.macro.VIXCLS?.[i - 1] > 30)) },
];

function nextWeekday(t: number) {
  const d = new Date(t), wd = d.getUTCDay();
  return new Date(t + (wd === 5 ? 3 : wd === 6 ? 2 : 1) * 864e5);
}

function levelTouch(f: Features, side: "support" | "resistance") {
  const out = new Uint8Array(f.n);
  const piv = pivots(f, 3);
  const a = f.atr(14);
  for (let i = 60; i < f.n; i++) {
    if (!Number.isFinite(a[i])) continue;
    // cheap pre-filter: only evaluate bars with a meaningful wick
    const lv = levelsAt(f, i - 1, { k: 3, lookback: 250, piv }).filter((l) => l.type === side && l.touches >= 2);
    for (const l of lv) {
      if (side === "support" && f.l[i] <= l.price + 0.2 * a[i] && f.l[i] >= l.price - 0.5 * a[i] && f.c[i] > l.price && f.c[i] > f.o[i]) { out[i] = 1; break; }
      if (side === "resistance" && f.h[i] >= l.price - 0.2 * a[i] && f.h[i] <= l.price + 0.5 * a[i] && f.c[i] < l.price && f.c[i] < f.o[i]) { out[i] = 1; break; }
    }
  }
  return out;
}

function doubleTB(f: Features, kind: "top" | "bottom") {
  const out = new Uint8Array(f.n);
  const k = 3, piv = pivots(f, k), a = f.atr(14);
  const idx = kind === "bottom" ? piv.lows : piv.highs;
  const val = (i: number) => (kind === "bottom" ? f.l[i] : f.h[i]);
  const armed: { neck: number; until: number }[] = [];
  let pi = 0;
  for (let i = 0; i < f.n; i++) {
    // pivots confirmed at bar p + k
    while (pi < idx.length && idx[pi] + k <= i) {
      const p2 = idx[pi];
      for (let q = pi - 1; q >= 0; q--) {
        const p1 = idx[q];
        if (p2 - p1 > 60) break;
        if (p2 - p1 < 8 || !Number.isFinite(a[p2])) continue;
        if (Math.abs(val(p1) - val(p2)) <= 0.5 * a[p2]) {
          let neck = kind === "bottom" ? -Infinity : Infinity;
          for (let j = p1; j <= p2; j++) neck = kind === "bottom" ? Math.max(neck, f.h[j]) : Math.min(neck, f.l[j]);
          armed.push({ neck, until: p2 + 30 });
          break;
        }
      }
      pi++;
    }
    for (let z = armed.length - 1; z >= 0; z--) {
      const ar = armed[z];
      if (i > ar.until) { armed.splice(z, 1); continue; }
      if ((kind === "bottom" && f.c[i] > ar.neck && f.c[i - 1] <= ar.neck) || (kind === "top" && f.c[i] < ar.neck && f.c[i - 1] >= ar.neck)) {
        out[i] = 1;
        armed.splice(z, 1);
      }
    }
  }
  return out;
}

function asiaBreak(f: Features, up: boolean) {
  const out = new Uint8Array(f.n);
  let day = -1, hi = -Infinity, lo = Infinity, fired = false;
  for (let i = 0; i < f.n; i++) {
    const d = new Date(f.bars[i].t);
    const dk = Math.floor(f.bars[i].t / 864e5);
    if (dk !== day) { day = dk; hi = -Infinity; lo = Infinity; fired = false; }
    const hr = d.getUTCHours();
    if (hr < 7) { hi = Math.max(hi, f.h[i]); lo = Math.min(lo, f.l[i]); continue; }
    if (hr >= 7 && hr < 10 && !fired && Number.isFinite(hi)) {
      if (up && f.c[i] > hi) { out[i] = 1; fired = true; }
      if (!up && f.c[i] < lo) { out[i] = 1; fired = true; }
    }
  }
  return out;
}

export function setupsFor(tf: TF) {
  return SETUPS.filter((s) => s.tfs === "all" || s.tfs.includes(tf));
}
