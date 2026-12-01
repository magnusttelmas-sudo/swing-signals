import { NextResponse } from "next/server";
import { loadBars } from "@/lib/data/store";
import { Features } from "@/lib/quant/features";
import { strategyById } from "@/lib/backtest/strategies";
import { simulate, metrics, breakdown, equityCurve } from "@/lib/backtest/engine";
import { walkForward, WF_WINDOWS } from "@/lib/backtest/walkforward";
import { macroInput } from "@/lib/jobs/common";
import { TF_MINUTES, type TF } from "@/lib/config";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const b = await req.json();
  const s = strategyById(b.strategy);
  const tf = b.timeframe as TF;
  if (!s || !s.tfs.includes(tf)) return NextResponse.json({ error: "Unknown strategy/timeframe combination" }, { status: 400 });
  const costs = { spread: +b.costs?.spread || 0, slippage: +b.costs?.slippage || 0, commissionPerLot: +b.costs?.commissionPerLot || 0 };
  const bars = (await loadBars(tf, { limit: tf === "1day" ? undefined : 40000 })).filter((x) => x.t + TF_MINUTES[tf] * 6e4 <= Date.now());
  if (bars.length < 400) return NextResponse.json({ error: `Only ${bars.length} ${tf} bars stored — not enough to test.` }, { status: 400 });
  const f = new Features(bars, tf, s.needsMacro ? await macroInput() : undefined);
  const fromT = b.from ? Date.parse(b.from) : 0, toT = b.to ? Date.parse(b.to) + 864e5 : Infinity;
  const fromI = Math.max(210, bars.findIndex((x) => x.t >= fromT)), toIraw = bars.findIndex((x) => x.t > toT);
  const toI = toIraw < 0 ? bars.length : toIraw;
  const riskPct = +b.riskPct || 1;
  const t0 = Date.now();
  if (b.mode === "walkforward") {
    const wf = walkForward(f, s, costs, WF_WINDOWS[tf]);
    const tr = wf.oosTrades;
    return NextResponse.json({
      mode: "walkforward", bars: bars.length, ms: Date.now() - t0,
      metrics: wf.oos, isBest: wf.isBest, folds: wf.folds, regimes: wf.regimes, bySide: wf.bySide, byYear: wf.byYear, current: wf.current,
      equity: equityCurve(tr, riskPct), trades: tr.slice(-300).map(slim),
      gross: tr.length ? metrics(tr.map((t) => ({ ...t, r: t.rGross })), f, { from: f.bars.findIndex((x) => x.t >= (wf.oosFrom ?? 0)) }) : null,
    });
  }
  const params = { ...s.defaults, ...(b.params ?? {}) };
  const tr = simulate(f, s, params, { from: fromI, to: toI, costs, sides: b.sides ?? "both" });
  const gross = simulate(f, s, params, { from: fromI, to: toI, costs: { spread: 0, slippage: 0, commissionPerLot: 0 }, sides: b.sides ?? "both" });
  return NextResponse.json({
    mode: "single", bars: toI - fromI, ms: Date.now() - t0, params,
    metrics: tr.length ? metrics(tr, f, { riskPct, from: fromI, to: toI }) : null,
    gross: gross.length ? metrics(gross, f, { riskPct, from: fromI, to: toI }) : null,
    regimes: breakdown(tr, (t) => t.regime), bySide: breakdown(tr, (t) => (t.side > 0 ? "long" : "short")), byYear: breakdown(tr, (t) => String(new Date(t.entryTs).getUTCFullYear())),
    equity: equityCurve(tr, riskPct), trades: tr.slice(-300).map(slim),
    warning: "Single-run backtest with hand-picked parameters is IN-SAMPLE. Use walk-forward mode to judge whether it would really have made money.",
  });
}
const slim = (t: any) => ({ side: t.side > 0 ? "long" : "short", entryTs: t.entryTs, exitTs: t.exitTs, entry: t.entry, exit: t.exit, r: t.r, outcome: t.outcome, regime: t.regime });
