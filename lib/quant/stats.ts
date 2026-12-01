// Small, dependency-free statistics toolkit.

export const mean = (x: number[]) => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : NaN);
export function std(x: number[]) {
  if (x.length < 2) return NaN;
  const m = mean(x);
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
}
export function median(x: number[]) {
  if (!x.length) return NaN;
  const s = [...x].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function quantile(x: number[], p: number) {
  if (!x.length) return NaN;
  const s = [...x].sort((a, b) => a - b);
  const idx = (s.length - 1) * p, lo = Math.floor(idx), hi = Math.ceil(idx);
  return s[lo] + (s[hi] - s[lo]) * (idx - lo);
}

function gammaln(x: number) {
  const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
  let y = x, tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let ser = 1.000000000190015;
  for (const ci of c) ser += ci / ++y;
  return -tmp + Math.log((2.5066282746310005 * ser) / x);
}
function betacf(a: number, b: number, x: number) {
  const MAXIT = 200, EPS = 3e-14, FPMIN = 1e-300;
  let qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
/** Regularized incomplete beta I_x(a,b) */
export function ibeta(x: number, a: number, b: number) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}
/** Two-sided p-value for Student t with df degrees of freedom */
export function tPValue(t: number, df: number) {
  if (!Number.isFinite(t) || df <= 0) return 1;
  return ibeta(df / (df + t * t), df / 2, 0.5);
}
export function normCdf(z: number) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989422804014327 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** One-sample t-test of mean(x) against mu. */
export function tTest(x: number[], mu = 0) {
  const n = x.length, m = mean(x), s = std(x);
  const t = n > 1 && s > 0 ? ((m - mu) / s) * Math.sqrt(n) : 0;
  return { n, mean: m, sd: s, t, p: n > 1 ? tPValue(t, n - 1) : 1, se: s / Math.sqrt(n) };
}

/** Two-sided binomial test (normal approximation with continuity correction; exact-ish for small n via ibeta). */
export function binomTest(k: number, n: number, p0: number) {
  if (n === 0) return 1;
  // exact two-sided via tail probabilities using incomplete beta
  const cdf = (kk: number) => (kk < 0 ? 0 : kk >= n ? 1 : 1 - ibeta(p0, kk + 1, n - kk));
  const expected = n * p0;
  const pv = k >= expected ? 1 - cdf(k - 1) : cdf(k);
  return Math.min(1, 2 * pv);
}
/** One-sided p-value P(X >= k) */
export function binomUpper(k: number, n: number, p0: number) {
  if (k <= 0) return 1;
  if (k > n) return 0;
  return ibeta(p0, k, n - k + 1);
}
/** One-sided p-value P(X <= k) */
export function binomLower(k: number, n: number, p0: number) {
  if (k >= n) return 1;
  return 1 - ibeta(p0, k + 1, n - k);
}

/** Wilson score interval for a proportion */
export function wilson(k: number, n: number, z = 1.96) {
  if (n === 0) return { p: NaN, lo: NaN, hi: NaN };
  const p = k / n, z2 = z * z;
  const den = 1 + z2 / n, centre = (p + z2 / (2 * n)) / den;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / den;
  return { p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

/** Benjamini–Hochberg adjusted q-values (same order as input) */
export function bhAdjust(p: number[]): number[] {
  const n = p.length;
  const idx = p.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const q = new Array(n).fill(1);
  let prev = 1;
  for (let r = n - 1; r >= 0; r--) {
    const [pv, i] = idx[r];
    prev = Math.min(prev, (pv * n) / (r + 1));
    q[i] = Math.min(1, prev);
  }
  return q;
}

export function pearson(x: number[], y: number[]) {
  const n = Math.min(x.length, y.length);
  if (n < 3) return { r: NaN, n, t: NaN, p: 1 };
  const mx = mean(x.slice(0, n)), my = mean(y.slice(0, n));
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  const r = sxy / Math.sqrt(sxx * syy);
  const t = r * Math.sqrt((n - 2) / Math.max(1e-12, 1 - r * r));
  return { r, n, t, p: tPValue(t, n - 2) };
}

/** Simple OLS y = a + b x */
export function ols(x: number[], y: number[]) {
  const n = x.length, mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; }
  const b = sxy / sxx, a = my - b * mx;
  let sse = 0;
  for (let i = 0; i < n; i++) sse += (y[i] - a - b * x[i]) ** 2;
  const se = Math.sqrt(sse / (n - 2) / sxx);
  const t = b / se;
  return { a, b, se, t, p: tPValue(t, n - 2), n, r2: 1 - sse / y.reduce((s, v) => s + (v - my) ** 2, 0) };
}

/** Deterministic PRNG for reproducible bootstraps */
export function rng(seed = 42) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
