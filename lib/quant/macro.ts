// Gold vs macro variables. Uses WEEKLY (5-trading-day, non-overlapping) changes to avoid the
// timing mismatch between the gold daily close and US market closes, and to reduce autocorrelation.
import type { Bar, MacroPoint } from "../types";
import { pearson, ols, tPValue } from "./stats";

const dkey = (t: number) => new Date(t).toISOString().slice(0, 10);

export interface MacroRel {
  id: string; name: string; unit: string;
  windows: { label: string; r: number; beta: number; betaUnit: string; n: number; p: number }[];
  predictive: { horizon: number; isR: number; isN: number; isP: number; oosR: number; oosN: number; oosP: number; verdict: string };
  rolling: { t: number; r: number }[];
}

export function macroRelationships(gold: Bar[], series: { id: string; name: string; unit: string; points: MacroPoint[]; pct?: boolean }[]): MacroRel[] {
  const out: MacroRel[] = [];
  for (const s of series) {
    const m = new Map(s.points.map((p) => [p.date, p.value]));
    // aligned (same calendar date) observations
    const al: { t: number; g: number; x: number }[] = [];
    for (const b of gold) { const v = m.get(dkey(b.t)); if (v != null) al.push({ t: b.t, g: b.c, x: v }); }
    if (al.length < 200) continue;
    const step = 5;
    const wk: { t: number; dg: number; dx: number }[] = [];
    for (let i = step; i < al.length; i += step) {
      const dx = s.pct ? (al[i].x / al[i - step].x - 1) * 100 : al[i].x - al[i - step].x;
      wk.push({ t: al[i].t, dg: Math.log(al[i].g / al[i - step].g) * 100, dx });
    }
    const now = al[al.length - 1].t;
    const windows = [
      { label: "Full sample", from: 0 },
      { label: "Last 3y", from: now - 3 * 365 * 864e5 },
      { label: "Last 1y", from: now - 365 * 864e5 },
    ].map((w) => {
      const xs = wk.filter((p) => p.t >= w.from);
      const pr = pearson(xs.map((p) => p.dx), xs.map((p) => p.dg));
      const reg = xs.length > 5 ? ols(xs.map((p) => p.dx), xs.map((p) => p.dg)) : null;
      const scale = s.pct ? 1 : s.unit === "%" ? 0.1 : 1;
      return {
        label: w.label, r: pr.r, n: pr.n, p: pr.p,
        beta: reg ? reg.b * scale : NaN,
        betaUnit: s.pct ? "% gold per +1% move" : s.unit === "%" ? "% gold per +10bp" : `% gold per +1 ${s.unit}`,
      };
    });
    // Predictive test: lagged 20d change in X (known at t-1) vs gold return over the next 20 days
    const H = 20, pts: { x: number; y: number }[] = [];
    for (let i = H + 1; i + H < al.length; i += H) {
      const dx = s.pct ? (al[i - 1].x / al[i - 1 - H].x - 1) * 100 : al[i - 1].x - al[i - 1 - H].x;
      pts.push({ x: dx, y: Math.log(al[i + H].g / al[i].g) });
    }
    const sp = Math.floor(pts.length * 0.7);
    const isP = pearson(pts.slice(0, sp).map((p) => p.x), pts.slice(0, sp).map((p) => p.y));
    const oosP = pearson(pts.slice(sp).map((p) => p.x), pts.slice(sp).map((p) => p.y));
    const oosOneSided = Math.sign(oosP.r) === Math.sign(isP.r) ? tPValue(oosP.t, oosP.n - 2) / 2 : 1;
    const verdict = isP.p < 0.05 && oosOneSided < 0.1 ? "Predictive (IS & OOS)" : isP.p < 0.05 ? "IS only — failed out-of-sample" : "No predictive power found";
    // Rolling 52-week correlation (weekly points)
    const rolling: { t: number; r: number }[] = [];
    for (let i = 52; i < wk.length; i++) {
      const xs = wk.slice(i - 52, i);
      rolling.push({ t: wk[i].t, r: pearson(xs.map((p) => p.dx), xs.map((p) => p.dg)).r });
    }
    out.push({
      id: s.id, name: s.name, unit: s.unit, windows,
      predictive: { horizon: H, isR: isP.r, isN: isP.n, isP: isP.p, oosR: oosP.r, oosN: oosP.n, oosP: oosOneSided, verdict },
      rolling,
    });
  }
  return out;
}

export function macroSnapshot(series: { id: string; name: string; unit: string; freq: string; points: MacroPoint[] }[]) {
  return series
    .filter((s) => s.points.length)
    .map((s) => {
      const p = s.points, last = p[p.length - 1];
      const back = (days: number) => {
        const cutoff = Date.parse(last.date) - days * 864e5;
        for (let i = p.length - 1; i >= 0; i--) if (Date.parse(p[i].date) <= cutoff) return p[i].value;
        return NaN;
      };
      const yoy = s.freq === "M" ? (last.value / back(365) - 1) * 100 : NaN;
      return {
        id: s.id, name: s.name, unit: s.unit, freq: s.freq, date: last.date, value: last.value,
        chg20d: s.freq === "D" ? last.value - back(28) : NaN,
        chg1y: last.value - back(365),
        yoyPct: yoy,
      };
    });
}
