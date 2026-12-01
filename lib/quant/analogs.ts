// Historical analogs: find past days whose market state most resembles today and look at what
// happened next. The method itself is validated walk-forward before its output is trusted.
import type { Features } from "./features";
import { mean, median, binomUpper, pearson } from "./stats";

function vec(f: Features, i: number, useMacro: boolean): number[] | null {
  if (i < 200) return null;
  const a = f.atr(14)[i];
  const v = [
    Math.log(f.c[i] / f.c[i - 20]),
    Math.log(f.c[i] / f.c[i - 60]),
    f.rsi(14)[i] / 100,
    (f.c[i] - f.sma(200)[i]) / a,
    f.volRank[i],
  ];
  if (useMacro) v.push(f.macroChange("DFII10", 20)[i], f.macroPctChange("DTWEXBGS", 20)[i]);
  return v.every(Number.isFinite) ? v : null;
}

function neighbours(f: Features, X: (number[] | null)[], sc: { m: number[]; s: number[] }, i: number, h: number, k: number) {
  const q = X[i];
  if (!q) return [];
  const cand: { j: number; d: number }[] = [];
  for (let j = 200; j + h <= i; j++) {
    const x = X[j];
    if (!x) continue;
    let d = 0;
    for (let z = 0; z < q.length; z++) d += ((q[z] - x[z]) / sc.s[z]) ** 2;
    cand.push({ j, d });
  }
  cand.sort((a, b) => a.d - b.d);
  const picked: { j: number; d: number }[] = [];
  for (const c of cand) {
    if (picked.every((p) => Math.abs(p.j - c.j) >= 10)) picked.push(c);
    if (picked.length >= k) break;
  }
  return picked;
}

export function analogStudy(f: Features, opts: { h?: number; k?: number } = {}) {
  const h = opts.h ?? 20, k = opts.k ?? 25;
  const useMacro = Number.isFinite(f.macroChange("DFII10", 20)[f.n - 1]) && Number.isFinite(f.macroPctChange("DTWEXBGS", 20)[f.n - 1]);
  const X = Array.from({ length: f.n }, (_, i) => vec(f, i, useMacro));
  const split = Math.floor(f.n * 0.7);
  // scaling from the first 70% only
  const dims = X.find(Boolean)?.length ?? 0;
  const sc = { m: new Array(dims).fill(0), s: new Array(dims).fill(1) };
  for (let z = 0; z < dims; z++) {
    const xs = X.slice(0, split).filter(Boolean).map((x) => x![z]);
    sc.m[z] = mean(xs);
    sc.s[z] = Math.sqrt(mean(xs.map((v) => (v - sc.m[z]) ** 2))) || 1;
  }
  const fwd = (j: number) => Math.log(f.c[j + h] / f.c[j]);
  // walk-forward validation on the last 30%, non-overlapping queries
  const preds: number[] = [], acts: number[] = [];
  let hits = 0, ups = 0;
  for (let i = split; i + h < f.n; i += h) {
    const nb = neighbours(f, X, sc, i, h, k);
    if (nb.length < k / 2) continue;
    const p = mean(nb.map((x) => fwd(x.j))), a = fwd(i);
    preds.push(p); acts.push(a);
    if (Math.sign(p) === Math.sign(a)) hits++;
    if (a > 0) ups++;
  }
  const n = preds.length;
  const baseline = n ? Math.max(ups / n, 1 - ups / n) : NaN;
  const pval = n ? binomUpper(hits, n, baseline) : 1;
  const corr = pearson(preds, acts);
  const validated = n >= 20 && pval < 0.1 && corr.r > 0;
  // today's analogs
  const nb = neighbours(f, X, sc, f.n - 1, h, k);
  const fwd5 = (j: number) => Math.log(f.c[j + 5] / f.c[j]);
  const fr = nb.map((x) => fwd(x.j)), fr5 = nb.map((x) => fwd5(x.j));
  let uncond = 0, uc = 0;
  for (let j = 200; j + h < f.n; j++) { uncond += fwd(j); uc++; }
  return {
    horizon: h, k, useMacro,
    validation: { n, hitRate: n ? hits / n : NaN, baseline, p: pval, corr: corr.r, validated },
    today: {
      n: nb.length,
      medianFwdPct: median(fr) * 100, meanFwdPct: mean(fr) * 100, pctUp: fr.filter((x) => x > 0).length / (fr.length || 1),
      median5dPct: median(fr5) * 100, unconditionalPct: (uncond / (uc || 1)) * 100,
      examples: nb.slice(0, 8).map((x) => ({ t: f.bars[x.j].t, fwd5Pct: fwd5(x.j) * 100, fwdPct: fwd(x.j) * 100, dist: x.d })),
    },
  };
}
