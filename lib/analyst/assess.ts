// Deterministic market assessment. Every statement is generated from measured data; nothing is invented.
import type { Features } from "../quant/features";
import { keyLevels, type Level } from "../quant/levels";
import type { MacroRel } from "../quant/macro";
import type { EventStat } from "../quant/events";
import type { analogStudy } from "../quant/analogs";
import type { CalEvent } from "../types";
import { HORIZONS } from "../config";

export interface PatternRow { key: string; name: string; timeframe: string; horizon: number; direction: "long" | "short"; status: string; active_now: boolean; stats: any }
export interface ActiveSignalRow { id: number; strategy: string; timeframe: string; horizon: string; side: string; tier: string; price: number; entry_low: number; entry_high: number; stop: number; target: number; rr: number; status: string; stats: any; model_confidence: number }

export interface Assessment {
  asOf: number; price: number; bias: "bullish" | "bearish" | "neutral"; score: number;
  scoreNote: string;
  components: { name: string; reading: string; value: number; weight: number; evidence: string; validated: boolean }[];
  verdicts: { horizon: string; label: string; action: "BUY" | "SELL" | "NO TRADE"; reason: string; signalIds: number[] }[];
  levels: { daily: { supports: Level[]; resistances: Level[] }; h4: { supports: Level[]; resistances: Level[] } };
  scenarios: { name: string; trigger: string; targets: string; invalidation: string; history: string }[];
  catalysts: { title: string; ts: number; typicalMove: string }[];
  warnings: string[];
  analogs: ReturnType<typeof analogStudy> | null;
  trend: { daily: string; h4: string; h1: string };
  volatility: { atrDaily: number; atrPct: number; rank: number; label: string };
  summary: string[];
}

const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "n/a");
const pct = (x: number, d = 1) => (Number.isFinite(x) ? (x * 100).toFixed(d) + "%" : "n/a");

export function assess(input: {
  d1: Features; h4: Features | null; h1: Features | null;
  patterns: PatternRow[]; macroRels: MacroRel[]; macroSnap: any[];
  events: CalEvent[]; eventStats: EventStat[]; signals: ActiveSignalRow[];
  analogs: ReturnType<typeof analogStudy> | null; dataWarnings: string[]; livePrice?: number | null;
}): Assessment {
  const { d1, h4, h1 } = input;
  const i = d1.n - 1;
  const price = input.livePrice ?? (h1 ? h1.c[h1.n - 1] : d1.c[i]);
  const a = d1.atr(14)[i];
  const comps: Assessment["components"] = [];

  // 1) Trend structure (descriptive)
  const t = d1.trend(i);
  comps.push({
    name: "Daily trend structure", reading: t, value: t === "up" ? 1 : t === "down" ? -1 : 0, weight: 0.25, validated: false,
    evidence: `Close ${fx(d1.c[i])} vs SMA50 ${fx(d1.sma(50)[i])} / SMA200 ${fx(d1.sma(200)[i])}; ADX ${fx(d1.adx[i], 1)}`,
  });
  // 2) Momentum (descriptive)
  const r14 = d1.rsi(14)[i], mh = d1.macd.hist[i];
  comps.push({
    name: "Daily momentum", reading: r14 > 55 ? "positive" : r14 < 45 ? "negative" : "flat",
    value: Math.max(-1, Math.min(1, (r14 - 50) / 25)) * 0.7 + Math.sign(mh) * 0.3, weight: 0.1, validated: false,
    evidence: `RSI(14) ${fx(r14, 1)}, MACD histogram ${fx(mh, 2)}`,
  });
  // 3) Validated patterns active now
  const act = input.patterns.filter((p) => p.active_now && p.status === "validated");
  if (act.length) {
    const v = act.reduce((s, p) => s + (p.direction === "long" ? 1 : -1) * Math.min(1, Math.abs(p.stats.oos.hit - p.stats.oos.baseHit) * 5 + 0.3), 0) / act.length;
    comps.push({ name: "Validated patterns firing", reading: act.map((p) => p.name).join("; "), value: Math.max(-1, Math.min(1, v)), weight: 0.25, validated: true,
      evidence: act.map((p) => `${p.name} [${p.timeframe}, ${p.horizon} bars]: OOS hit ${pct(p.stats.oos.hit)} vs base ${pct(p.stats.oos.baseHit)} (n=${p.stats.oos.n})`).join(" · ") });
  } else {
    comps.push({ name: "Validated patterns firing", reading: "none", value: 0, weight: 0, validated: true, evidence: "No pattern that passed in- and out-of-sample testing is active on the latest bar." });
  }
  // 4) Historical analogs
  const an = input.analogs;
  if (an && an.today.n) {
    const dir = Math.sign(an.today.medianFwdPct - an.today.unconditionalPct);
    comps.push({
      name: `Historical analogs (${an.horizon}d)`, reading: `${pct(an.today.pctUp, 0)} of ${an.today.n} analogs rose; median ${fx(an.today.medianFwdPct, 2)}% vs ${fx(an.today.unconditionalPct, 2)}% typical`,
      value: an.validation.validated ? dir * Math.min(1, Math.abs(an.today.pctUp - 0.5) * 4) : 0,
      weight: an.validation.validated ? 0.15 : 0, validated: an.validation.validated,
      evidence: an.validation.validated
        ? `Method validated walk-forward: ${pct(an.validation.hitRate)} directional hit rate vs ${pct(an.validation.baseline)} baseline (n=${an.validation.n}, p=${fx(an.validation.p, 3)})`
        : `Method NOT validated out-of-sample (hit ${pct(an.validation.hitRate)} vs baseline ${pct(an.validation.baseline)}, n=${an.validation.n}) — shown for context, zero weight`,
    });
  }
  // 5) Macro context (real yields & USD), signed by the measured relationship
  const ry = d1.macroChange("DFII10", 20)[i], usd = d1.macroPctChange("DTWEXBGS", 20)[i];
  const rel = (id: string) => input.macroRels.find((m) => m.id === id);
  const ryRel = rel("DFII10")?.windows.find((w) => w.label === "Last 3y"), usdRel = rel("DTWEXBGS")?.windows.find((w) => w.label === "Last 3y");
  if (Number.isFinite(ry) || Number.isFinite(usd)) {
    let v = 0, parts: string[] = [], n = 0;
    if (Number.isFinite(ry) && ryRel && ryRel.p < 0.05) { v += Math.sign(ryRel.r) * Math.sign(ry) * Math.min(1, Math.abs(ry) / 0.25); n++; parts.push(`real yield ${ry > 0 ? "+" : ""}${fx(ry * 100, 0)}bp/20d (3y weekly corr ${fx(ryRel.r, 2)})`); }
    if (Number.isFinite(usd) && usdRel && usdRel.p < 0.05) { v += Math.sign(usdRel.r) * Math.sign(usd) * Math.min(1, Math.abs(usd) / 2); n++; parts.push(`broad USD ${usd > 0 ? "+" : ""}${fx(usd, 2)}%/20d (3y weekly corr ${fx(usdRel.r, 2)})`); }
    const predictive = ["DFII10", "DTWEXBGS"].some((id) => rel(id)?.predictive.verdict.startsWith("Predictive"));
    if (n) comps.push({ name: "Macro backdrop", reading: v > 0.2 ? "supportive" : v < -0.2 ? "headwind" : "mixed", value: Math.max(-1, Math.min(1, v / n)), weight: predictive ? 0.2 : 0.1, validated: predictive,
      evidence: parts.join("; ") + (predictive ? " — lagged changes passed the predictive test" : " — contemporaneous relationship only (explains moves, has not been shown to predict them)") });
  }
  // Fixed denominator = the weight ALL components could carry. Descriptive evidence alone therefore cannot
  // produce an extreme score; only validated components can push it towards ±100.
  const MAX_WEIGHT = 0.25 + 0.1 + 0.25 + 0.15 + 0.2;
  const wsum = MAX_WEIGHT;
  const validatedWeight = comps.filter((c) => c.validated && c.weight > 0).reduce((s, c) => s + c.weight, 0);
  const score = Math.round((comps.reduce((s, c) => s + c.value * c.weight, 0) / wsum) * 100);
  const bias = score > 25 ? "bullish" : score < -25 ? "bearish" : "neutral";

  // Horizon verdicts come ONLY from statistically supported signals
  const verdicts = HORIZONS.map((h) => {
    const sigs = input.signals.filter((s) => s.horizon === h.id && ["A", "B"].includes(s.tier) && ["pending", "open"].includes(s.status));
    const longs = sigs.filter((s) => s.side === "long"), shorts = sigs.filter((s) => s.side === "short");
    if (longs.length && shorts.length) return { horizon: h.id, label: h.label, action: "NO TRADE" as const, reason: "Conflicting supported signals — stand aside.", signalIds: sigs.map((s) => s.id) };
    if (longs.length) return { horizon: h.id, label: h.label, action: "BUY" as const, reason: `${longs.length} supported long signal(s): ${longs.map((s) => `${s.strategy} ${s.timeframe} (tier ${s.tier})`).join(", ")}`, signalIds: longs.map((s) => s.id) };
    if (shorts.length) return { horizon: h.id, label: h.label, action: "SELL" as const, reason: `${shorts.length} supported short signal(s): ${shorts.map((s) => `${s.strategy} ${s.timeframe} (tier ${s.tier})`).join(", ")}`, signalIds: shorts.map((s) => s.id) };
    return { horizon: h.id, label: h.label, action: "NO TRADE" as const, reason: "No statistically supported setup is active.", signalIds: [] };
  });

  const lvD = keyLevels(d1, i, 3, { k: 3, lookback: 250 });
  const lvH = h4 ? keyLevels(h4, h4.n - 1, 3, { k: 5, lookback: 400 }) : { supports: [], resistances: [] };
  const R1 = lvD.resistances[0] ?? lvH.resistances[0], R2 = lvD.resistances[1];
  const S1 = lvD.supports[0] ?? lvH.supports[0], S2 = lvD.supports[1];
  const pat = (k: string) => input.patterns.find((p) => p.key === k && p.timeframe === "1day" && p.horizon === 10);
  const hist = (p?: PatternRow) => p ? `History (${p.name}, 10-day): OOS ${p.stats.oos.n} events, avg ${fx(p.stats.oos.meanRet * 100, 2)}% vs ${fx(p.stats.oos.baseMean * 100, 2)}% baseline — status: ${p.status}` : "No historical test available yet.";
  const scenarios = [
    { name: "Bullish", trigger: R1 ? `Daily close above resistance ${fx(R1.price)} (${R1.touches} touches)` : `Daily close above prior 20-day high ${fx(d1.hi(20)[i])}`,
      targets: R2 ? `${fx(R2.price)}` : `${fx((R1?.price ?? price) + 1.5 * a)} (+1.5 ATR)`, invalidation: S1 ? `Close below ${fx(S1.price)}` : `Close below ${fx(price - 1.5 * a)}`, history: hist(pat("brk20_up")) },
    { name: "Bearish", trigger: S1 ? `Daily close below support ${fx(S1.price)} (${S1.touches} touches)` : `Daily close below prior 20-day low ${fx(d1.lo(20)[i])}`,
      targets: S2 ? `${fx(S2.price)}` : `${fx((S1?.price ?? price) - 1.5 * a)} (−1.5 ATR)`, invalidation: R1 ? `Close above ${fx(R1.price)}` : `Close above ${fx(price + 1.5 * a)}`, history: hist(pat("brk20_dn")) },
    { name: "Consolidation", trigger: `Price holds between ${fx(S1?.price ?? price - a)} and ${fx(R1?.price ?? price + a)}`, targets: "Range edges; mean-reversion setups favoured", invalidation: "Decisive daily close outside the range", history: hist(pat("fake_up")) },
  ];

  const now = Date.now();
  const catalysts = input.events.filter((e) => e.ts > now && e.ts < now + 14 * 864e5).slice(0, 8).map((e) => {
    const st = input.eventStats.find((s) => s.kind === e.kind);
    return { title: e.title, ts: e.ts, typicalMove: st ? `typical day ±${fx(st.dailyAbsMovePct, 2)}% (≈$${fx(st.typicalMoveUsd, 0)}), ${fx(st.dailyRatio, 1)}× a normal day` : "no history yet" };
  });

  const warnings = [...input.dataWarnings];
  const vr = d1.volRank[i];
  if (vr > 0.9) warnings.push(`Daily volatility is in the top ${Math.round((1 - vr) * 100) || 1}% of the past year — conditions are unusually unpredictable; reduce size.`);
  const soon = input.events.find((e) => e.ts > now && e.ts < now + 864e5);
  if (soon) warnings.push(`${soon.title} within 24h (${new Date(soon.ts).toUTCString().slice(17, 22)} UTC) — expect a volatility spike.`);
  if (h1 && h1.vol(h1.n - 1) === "high" && d1.vol(i) !== "high") warnings.push("Intraday volatility elevated relative to the daily regime.");

  const summary: string[] = [];
  summary.push(`Gold at ${fx(price)} — daily trend ${t}, ${d1.vol(i)} volatility (ATR ${fx(a)} ≈ ${fx((a / price) * 100, 2)}%).`);
  summary.push(`Evidence-weighted score ${score > 0 ? "+" : ""}${score} → ${bias === "neutral" ? "no strong directional edge (consolidation more likely than a trend call)" : `${bias} lean`}${validatedWeight === 0 ? " — based only on descriptive trend/momentum/macro context; no validated evidence is currently active" : ""}.`);
  const act2 = verdicts.filter((v) => v.action !== "NO TRADE");
  summary.push(act2.length ? `Actionable: ${act2.map((v) => `${v.label} ${v.action}`).join(", ")}.` : "No statistically supported trade right now — HOLD / NO TRADE on all horizons.");
  if (act.length) summary.push(`Validated patterns active: ${act.map((p) => p.name).join(", ")}.`);
  if (catalysts[0]) summary.push(`Next catalyst: ${catalysts[0].title} on ${new Date(catalysts[0].ts).toUTCString().slice(0, 22)} UTC.`);

  return {
    asOf: d1.bars[i].t, price, bias, score,
    scoreNote: "Evidence-weighted score from −100 to +100. It is NOT a probability; only validated components carry full weight.",
    components: comps, verdicts, levels: { daily: lvD, h4: lvH }, scenarios, catalysts, warnings, analogs: an,
    trend: { daily: t, h4: h4 ? h4.trend(h4.n - 1) : "n/a", h1: h1 ? h1.trend(h1.n - 1) : "n/a" },
    volatility: { atrDaily: a, atrPct: (a / price) * 100, rank: vr, label: d1.vol(i) },
    summary,
  };
}
