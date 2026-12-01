// Turns a strategy trigger on the latest CLOSED bar into a fully specified signal.
// Probabilities shown to the user come ONLY from walk-forward out-of-sample trades of that exact
// strategy version (statistical). "Model confidence" is a separate, explicitly subjective score.
import type { Features } from "../quant/features";
import { strategyById, type Params } from "../backtest/strategies";
import { horizonOf, TF_MINUTES, type TF } from "../config";
import type { Metrics } from "../backtest/engine";
import { wilson } from "../quant/stats";

export interface StrategyVersion {
  id: number; strategy: string; timeframe: TF; params: Params;
  oos_metrics: Metrics & { regimes?: { key: string; trades: number; expectancyR: number; winRate: number }[]; recent?: any };
}
export interface Context {
  validatedActive: { key: string; name: string; direction: "long" | "short"; timeframe: string; horizon: number; oosHit: number; oosN: number }[];
  macroBias: number | null; // -1..1, from validated macro relationships (null if unavailable)
  nextHighImpact: { title: string; ts: number } | null;
  volRank: number; // 0..1 on this timeframe
}

export interface SignalDraft {
  strategy: string; versionId: number; timeframe: TF; horizon: string; side: "long" | "short";
  barTs: number; price: number; entryLow: number; entryHigh: number; stop: number; target: number; rr: number;
  tier: "A" | "B" | "C"; modelConfidence: number; regime: string;
  stats: {
    source: string; n: number; winRate: number; winLo: number; winHi: number; breakeven: number;
    expectancyR: number; profitFactor: number; regimeN: number | null; regimeExpR: number | null; maxDrawdownPct: number;
  };
  explanation: { why: string[]; evidence: string[]; confluence: string[]; risks: string[]; invalidation: string[]; confidenceParts: { name: string; points: number; max: number }[] };
  validUntil: number; maxHoldUntil: number;
}

/**
 * Quality tiers. ~25 strategy×timeframe combinations are tested, so a lone t≈2 result is expected
 * by chance. Tier A needs t ≥ 3 on out-of-sample expectancy (≈ Bonferroni-adjusted p < 0.05 across
 * 25 tests); tier B needs t ≥ 2 (nominally significant, not robust to multiple testing).
 */
export const TIER_T = { A: 3.0, B: 2.0 };
export function tierOf(m: Metrics, rr: number): "A" | "B" | "C" {
  const be = Number.isFinite(m.breakevenWinRate) ? m.breakevenWinRate : 1 / (1 + rr);
  const t = Number.isFinite(m.expectancyT) ? m.expectancyT : 0;
  if (m.trades >= 30 && t >= TIER_T.A && m.winLo > be && m.profitFactor > 1.2) return "A";
  if (m.trades >= 30 && t >= TIER_T.B && m.winRate > be && m.expectancyR > 0.05 && m.profitFactor > 1.1) return "B";
  return "C";
}

export function buildSignal(f: Features, v: StrategyVersion, ctx: Context, i = f.n - 1): SignalDraft | null {
  const strat = strategyById(v.strategy);
  if (!strat) return null;
  const e = strat.signal(f, i, v.params);
  if (!e) return null;
  const m = v.oos_metrics;
  const a = f.atr(14)[i], c = f.c[i], s = e.side;
  const side = s > 0 ? "long" : "short";
  const stop = c - s * e.stop, target = c + s * e.stop * e.tgtR;
  // entry zone: don't chase more than 0.15 ATR beyond the signal close; accept up to 0.3 ATR better
  const entryLow = s > 0 ? c - 0.3 * a : c - 0.15 * a;
  const entryHigh = s > 0 ? c + 0.15 * a : c + 0.3 * a;
  const tfMs = TF_MINUTES[f.tf] * 60_000;
  const barClose = f.bars[i].t + tfMs;
  const regime = f.regime(i);
  const reg = m.regimes?.find((r) => r.key === regime);
  const w = wilson(m.wins, m.trades);
  const tier = tierOf(m, e.tgtR);

  // ----- subjective model confidence (0–100), every component disclosed
  const parts: { name: string; points: number; max: number }[] = [];
  const tStat = Number.isFinite(m.expectancyT) ? m.expectancyT : 0;
  parts.push({ name: "Out-of-sample evidence (t-stat of expectancy)", points: Math.round(Math.max(0, Math.min(40, tStat * 13))), max: 40 });
  parts.push({ name: "Works in current regime", points: reg && reg.trades >= 10 ? (reg.expectancyR > 0 ? 20 : 0) : 8, max: 20 });
  const conf = ctx.validatedActive.filter((p) => p.direction === side);
  const against = ctx.validatedActive.filter((p) => p.direction !== side);
  parts.push({ name: "Confluence with validated patterns", points: Math.max(0, Math.min(15, conf.length * 6 - against.length * 6 + 3)), max: 15 });
  const mb = ctx.macroBias;
  parts.push({ name: "Macro alignment", points: mb == null ? 5 : Math.round(7.5 + 7.5 * mb * s), max: 15 });
  const eventSoon = ctx.nextHighImpact && ctx.nextHighImpact.ts - barClose < Math.max(tfMs * e.maxBars, 864e5) && ctx.nextHighImpact.ts > barClose;
  parts.push({ name: "Event & volatility risk", points: (eventSoon ? 0 : 6) + (ctx.volRank > 0.9 ? 0 : 4), max: 10 });
  const modelConfidence = Math.max(0, Math.min(100, parts.reduce((a2, p) => a2 + p.points, 0)));

  const fx = (x: number, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : "n/a");
  const evidence = [
    `${m.trades} walk-forward out-of-sample trades: win rate ${fx(m.winRate * 100)}% (95% CI ${fx(w.lo * 100)}–${fx(w.hi * 100)}%) vs ${fx(m.breakevenWinRate * 100)}% needed to break even after costs`,
    `Expectancy ${fx(m.expectancyR, 2)}R per trade, profit factor ${fx(m.profitFactor, 2)}, max drawdown ${fx(m.maxDrawdownPct)}% at 1% risk/trade`,
  ];
  if (reg) evidence.push(`In the current regime (${regime}): ${reg.trades} trades, expectancy ${fx(reg.expectancyR, 2)}R`);
  if (m.recent) evidence.push(`Last ${m.recent.n} OOS trades: win rate ${fx(m.recent.winRate * 100)}%, expectancy ${fx(m.recent.expR, 2)}R`);
  const risks: string[] = [];
  if (tier === "C") risks.push(`Not statistically supported: out-of-sample expectancy t-stat ${fx(m.expectancyT, 2)} (needs ≥ ${TIER_T.B} for tier B, ≥ ${TIER_T.A} for tier A after multiple-testing). Informational only.`);
  if (tier === "B") risks.push("Tier B: nominally significant, but not robust to testing many strategies at once — treat as a candidate, size down.");
  if (eventSoon) risks.push(`High-impact event inside the holding window: ${ctx.nextHighImpact!.title} at ${new Date(ctx.nextHighImpact!.ts).toUTCString().slice(5, 22)} UTC`);
  if (ctx.volRank > 0.9) risks.push("Volatility in the top 10% of its recent range — wider swings, slippage more likely.");
  if (against.length) risks.push(`${against.length} validated pattern(s) currently point the other way.`);

  return {
    strategy: v.strategy, versionId: v.id, timeframe: f.tf, horizon: horizonOf(f.tf), side,
    barTs: f.bars[i].t, price: c, entryLow, entryHigh, stop, target, rr: e.tgtR,
    tier, modelConfidence, regime,
    stats: {
      source: "walk-forward out-of-sample, net of costs", n: m.trades, winRate: m.winRate, winLo: w.lo, winHi: w.hi,
      breakeven: m.breakevenWinRate, expectancyR: m.expectancyR, profitFactor: m.profitFactor,
      regimeN: reg?.trades ?? null, regimeExpR: reg?.expectancyR ?? null, maxDrawdownPct: m.maxDrawdownPct,
    },
    explanation: {
      why: e.why, evidence,
      confluence: conf.map((p) => `${p.name} (${p.timeframe}, ${p.horizon}-bar horizon): OOS hit rate ${fx(p.oosHit * 100)}% over ${p.oosN} events`),
      risks,
      invalidation: [...e.invalidation, `Stop-loss at ${fx(stop, 2)}`, `Not filled inside ${fx(entryLow, 2)}–${fx(entryHigh, 2)} within ${2} bars`],
      confidenceParts: parts,
    },
    validUntil: barClose + 2 * tfMs,
    maxHoldUntil: barClose + (e.maxBars + 2) * tfMs,
  };
}
