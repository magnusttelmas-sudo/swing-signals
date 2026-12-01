// All indicators are causal: value at index i uses only data at indices <= i. NaN = not enough history.
import type { Bar } from "../types";

export type Series = Float64Array;
const nanArr = (n: number) => new Float64Array(n).fill(NaN);

export function sma(x: ArrayLike<number>, n: number): Series {
  const out = nanArr(x.length);
  let s = 0, cnt = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i]; cnt++;
    if (cnt > n) { s -= x[i - n]; cnt--; }
    if (cnt === n) out[i] = s / n;
  }
  return out;
}

export function ema(x: ArrayLike<number>, n: number): Series {
  const out = nanArr(x.length);
  const k = 2 / (n + 1);
  let prev = NaN, s = 0;
  for (let i = 0; i < x.length; i++) {
    if (i < n - 1) { s += x[i]; continue; }
    if (i === n - 1) { s += x[i]; prev = s / n; out[i] = prev; continue; }
    prev = x[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/** Wilder's RSI */
export function rsi(c: ArrayLike<number>, n: number): Series {
  const out = nanArr(c.length);
  let ag = 0, al = 0;
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    const g = d > 0 ? d : 0, l = d < 0 ? -d : 0;
    if (i <= n) {
      ag += g; al += l;
      if (i === n) { ag /= n; al /= n; out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al); }
    } else {
      ag = (ag * (n - 1) + g) / n;
      al = (al * (n - 1) + l) / n;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
  }
  return out;
}

export function trueRange(b: Bar[]): Series {
  const out = new Float64Array(b.length);
  for (let i = 0; i < b.length; i++) {
    const pc = i > 0 ? b[i - 1].c : b[i].c;
    out[i] = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - pc), Math.abs(b[i].l - pc));
  }
  return out;
}

/** Wilder's ATR */
export function atr(b: Bar[], n = 14): Series {
  const tr = trueRange(b);
  const out = nanArr(b.length);
  let prev = NaN, s = 0;
  for (let i = 0; i < b.length; i++) {
    if (i < n) { s += tr[i]; if (i === n - 1) { prev = s / n; out[i] = prev; } continue; }
    prev = (prev * (n - 1) + tr[i]) / n;
    out[i] = prev;
  }
  return out;
}

export function macd(c: ArrayLike<number>, fast = 12, slow = 26, sig = 9) {
  const ef = ema(c, fast), es = ema(c, slow);
  const line = nanArr(c.length);
  for (let i = 0; i < c.length; i++) line[i] = ef[i] - es[i];
  const firstValid = line.findIndex((v) => !Number.isNaN(v));
  const signal = nanArr(c.length);
  if (firstValid >= 0) {
    const e = ema(line.subarray(firstValid), sig);
    signal.set(e, firstValid);
  }
  const hist = nanArr(c.length);
  for (let i = 0; i < c.length; i++) hist[i] = line[i] - signal[i];
  return { line, signal, hist };
}

export function rollingStd(x: ArrayLike<number>, n: number): Series {
  const out = nanArr(x.length);
  let s = 0, s2 = 0;
  for (let i = 0; i < x.length; i++) {
    s += x[i]; s2 += x[i] * x[i];
    if (i >= n) { s -= x[i - n]; s2 -= x[i - n] * x[i - n]; }
    if (i >= n - 1) out[i] = Math.sqrt(Math.max(0, (s2 - (s * s) / n) / (n - 1)));
  }
  return out;
}

export function bollinger(c: ArrayLike<number>, n = 20, k = 2) {
  const mid = sma(c, n), sd = rollingStd(c, n);
  const upper = nanArr(c.length), lower = nanArr(c.length), width = nanArr(c.length);
  for (let i = 0; i < c.length; i++) {
    upper[i] = mid[i] + k * sd[i];
    lower[i] = mid[i] - k * sd[i];
    width[i] = (upper[i] - lower[i]) / mid[i];
  }
  return { mid, upper, lower, width };
}

/** Highest high of the PREVIOUS n bars (excludes bar i). */
export function priorHighest(b: Bar[], n: number): Series {
  const out = nanArr(b.length);
  for (let i = n; i < b.length; i++) {
    let m = -Infinity;
    for (let j = i - n; j < i; j++) if (b[j].h > m) m = b[j].h;
    out[i] = m;
  }
  return out;
}
export function priorLowest(b: Bar[], n: number): Series {
  const out = nanArr(b.length);
  for (let i = n; i < b.length; i++) {
    let m = Infinity;
    for (let j = i - n; j < i; j++) if (b[j].l < m) m = b[j].l;
    out[i] = m;
  }
  return out;
}

/** Percentile rank of x[i] within the trailing window x[i-n+1..i] (0..1). */
export function rollingPctRank(x: ArrayLike<number>, n: number): Series {
  const out = nanArr(x.length);
  for (let i = n - 1; i < x.length; i++) {
    const v = x[i];
    if (Number.isNaN(v)) continue;
    let below = 0, valid = 0;
    for (let j = i - n + 1; j <= i; j++) {
      if (Number.isNaN(x[j])) continue;
      valid++;
      if (x[j] < v) below++;
    }
    if (valid >= n * 0.8) out[i] = below / (valid - 1 || 1);
  }
  return out;
}

/** ADX (Wilder) */
export function adx(b: Bar[], n = 14): Series {
  const len = b.length, out = nanArr(len);
  if (len < 2 * n + 1) return out;
  let trS = 0, pS = 0, mS = 0;
  const dx = nanArr(len);
  for (let i = 1; i < len; i++) {
    const up = b[i].h - b[i - 1].h, dn = b[i - 1].l - b[i].l;
    const pdm = up > dn && up > 0 ? up : 0, mdm = dn > up && dn > 0 ? dn : 0;
    const tr = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
    if (i <= n) { trS += tr; pS += pdm; mS += mdm; if (i < n) continue; }
    else { trS = trS - trS / n + tr; pS = pS - pS / n + pdm; mS = mS - mS / n + mdm; }
    const pdi = (100 * pS) / trS, mdi = (100 * mS) / trS;
    dx[i] = (100 * Math.abs(pdi - mdi)) / (pdi + mdi || 1);
  }
  let s = 0;
  for (let i = n; i < len; i++) {
    if (i < 2 * n) { s += dx[i]; if (i === 2 * n - 1) out[i] = s / n; continue; }
    out[i] = (out[i - 1] * (n - 1) + dx[i]) / n;
  }
  return out;
}
