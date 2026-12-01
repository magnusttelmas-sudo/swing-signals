import type { Features } from "./features";

export interface Level {
  price: number;
  type: "support" | "resistance";
  touches: number;
  lastTouch: number; // bar timestamp ms
  score: number;
  distAtr: number; // signed distance from price in ATRs
}

/** Swing pivots. A pivot at i is only CONFIRMED at bar i+k (needs k bars to the right). */
export function pivots(f: Features, k: number) {
  const highs: number[] = [], lows: number[] = [];
  for (let i = k; i < f.n - k; i++) {
    let isH = true, isL = true;
    for (let j = i - k; j <= i + k; j++) {
      if (j === i) continue;
      if (f.h[j] >= f.h[i]) isH = false;
      if (f.l[j] <= f.l[i]) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push(i);
    if (isL) lows.push(i);
  }
  return { highs, lows };
}

/** Clustered support/resistance levels using only information available at bar `at`. */
export function levelsAt(
  f: Features, at: number,
  opts: { k?: number; lookback?: number; tolAtr?: number; piv?: ReturnType<typeof pivots> } = {},
): Level[] {
  const k = opts.k ?? 3, lookback = opts.lookback ?? 250, tolAtr = opts.tolAtr ?? 0.4;
  const piv = opts.piv ?? pivots(f, k);
  const a = f.atr(14)[at];
  if (!Number.isFinite(a)) return [];
  const pts: { p: number; i: number }[] = [];
  const lo = at - lookback;
  for (const i of piv.highs) if (i >= lo && i + k <= at) pts.push({ p: f.h[i], i });
  for (const i of piv.lows) if (i >= lo && i + k <= at) pts.push({ p: f.l[i], i });
  pts.sort((x, y) => x.p - y.p);
  const tol = tolAtr * a;
  const clusters: { ps: number[]; is: number[] }[] = [];
  for (const pt of pts) {
    const last = clusters[clusters.length - 1];
    if (last && pt.p - last.ps[last.ps.length - 1] <= tol) { last.ps.push(pt.p); last.is.push(pt.i); }
    else clusters.push({ ps: [pt.p], is: [pt.i] });
  }
  const price = f.c[at];
  return clusters
    .map((cl) => {
      const p = cl.ps.reduce((s, v) => s + v, 0) / cl.ps.length;
      const last = Math.max(...cl.is);
      const recency = Math.exp(-(at - last) / lookback);
      return {
        price: p,
        type: p <= price ? ("support" as const) : ("resistance" as const),
        touches: cl.ps.length,
        lastTouch: f.bars[last].t,
        score: cl.ps.length * (0.5 + recency),
        distAtr: (p - price) / a,
      };
    })
    .filter((l) => l.touches >= 2 || Math.abs(l.distAtr) < 3);
}

/** The strongest levels nearest to price on each side. */
export function keyLevels(f: Features, at = f.n - 1, per = 3, opts: Parameters<typeof levelsAt>[2] = {}) {
  const lv = levelsAt(f, at, opts);
  const sup = lv.filter((l) => l.type === "support").sort((a, b) => b.price - a.price).filter((l) => l.touches >= 2).slice(0, per);
  const res = lv.filter((l) => l.type === "resistance").sort((a, b) => a.price - b.price).filter((l) => l.touches >= 2).slice(0, per);
  return { supports: sup, resistances: res };
}
