import { NextResponse } from "next/server";
import { loadBars } from "@/lib/data/store";
import { Features } from "@/lib/quant/features";
import { keyLevels } from "@/lib/quant/levels";
import { q, q1 } from "@/lib/db";
import { getRiskSettings, getCosts } from "@/lib/notify/settings";
import { positionSize } from "@/lib/signals/risk";
import { TIMEFRAMES, TF_MINUTES, type TF } from "@/lib/config";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const tf = (u.searchParams.get("tf") ?? "1h") as TF;
  if (!TIMEFRAMES.includes(tf)) return NextResponse.json({ error: "bad tf" }, { status: 400 });
  const limit = Math.min(5000, Number(u.searchParams.get("limit") ?? 1500));
  const bars = await loadBars(tf, { limit });
  let levels = { supports: [] as any[], resistances: [] as any[] };
  if (bars.length > 60) {
    const f = new Features(bars, tf);
    const k = ["1day", "1week"].includes(tf) ? 3 : 5;
    const lv = keyLevels(f, f.n - 1, 3, { k, lookback: Math.min(400, f.n - 1) });
    levels = { supports: lv.supports.map(({ price, type, touches }) => ({ price, type, touches })), resistances: lv.resistances.map(({ price, type, touches }) => ({ price, type, touches })) };
  }
  const from = bars[0]?.t ?? 0;
  const wf = await q<any>(`SELECT w.id, v.strategy, w.side, extract(epoch from w.entry_ts)*1000 entry_ts, extract(epoch from w.exit_ts)*1000 exit_ts, w.entry, w.exit, w.stop, w.target, w.r, w.outcome
    FROM wf_trades w JOIN strategy_versions v ON v.id=w.version_id WHERE v.active AND v.timeframe=$1 AND w.entry_ts >= to_timestamp($2/1000.0) ORDER BY w.entry_ts`, [tf, from]);
  const live = await q<any>(`SELECT id, strategy, side, extract(epoch from bar_ts)*1000 entry_ts, extract(epoch from closed_at)*1000 exit_ts, COALESCE(fill_price, price) entry, exit_price exit, stop, target, r_multiple r, status outcome, tier, status, timeframe src_tf, horizon, entry_low, entry_high, extract(epoch from max_hold_until)*1000 hold_until, explanation->'why'->>0 why
    FROM signals WHERE status <> 'cancelled' AND bar_ts >= to_timestamp($1/1000.0) - interval '7 days' ORDER BY bar_ts`, [from]);
  // bot heartbeat: one entry per finished live update, so the chart can show "still checking, nothing to do"
  const checks = await q<any>(`SELECT extract(epoch from started_at)*1000 t FROM job_log WHERE job='tick' AND ok AND started_at >= to_timestamp($1/1000.0) ORDER BY started_at`, [from]);
  // the one trade the bot is in right now (one-position rule), with a size from the user's risk settings
  const active = await q1<any>(`SELECT id, side, timeframe, horizon, tier, entry_low, entry_high, stop, target, rr, status, fill_price, (stats->>'winRate')::float win, (stats->>'breakeven')::float be, (stats->>'n')::int n,
    explanation->'why'->>0 why, extract(epoch from max_hold_until)*1000 hold_until FROM signals WHERE status IN ('pending','open') ORDER BY created_at LIMIT 1`);
  let plan = null;
  if (active) {
    const [risk, costs] = await Promise.all([getRiskSettings(), getCosts()]);
    const entry = active.fill_price ?? (active.entry_low + active.entry_high) / 2;
    plan = { ...active, hold_until: Number(active.hold_until), entry, capital: risk.capital, size: positionSize(entry, active.stop, risk, costs.spread + 2 * costs.slippage) };
  }
  const num = (x: any) => (x == null ? NaN : Number(x));
  const trades = [
    ...wf.map((t) => ({ ...t, entry_ts: num(t.entry_ts), exit_ts: num(t.exit_ts), kind: "backtest" })),
    ...live.map((t) => ({ ...t, entry_ts: num(t.entry_ts) + (t.src_tf === tf ? 0 : TF_MINUTES[t.src_tf as TF] * 60_000), exit_ts: num(t.exit_ts), exit: num(t.exit), r: num(t.r), hold_until: num(t.hold_until), kind: "live" })),
  ].sort((a, b) => a.entry_ts - b.entry_ts);
  return NextResponse.json({
    bars: bars.map(({ t, o, h, l, c }) => ({ t, o, h, l, c })),
    sources: [...new Set(bars.map((b) => b.src))],
    levels, trades, plan, checks: checks.map((c) => Number(c.t)),
  });
}
