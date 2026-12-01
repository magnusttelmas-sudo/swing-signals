// Live performance tracking and deterioration detection.
import { mean, binomLower, wilson } from "../quant/stats";

export interface ClosedSignal { strategy: string; timeframe: string; horizon: string; tier: string; regime: string | null; side: string; status: string; r_multiple: number | null; version_id: number | null; expected_win: number | null; created_at: string }

function agg(rows: ClosedSignal[]) {
  const traded = rows.filter((r) => r.r_multiple != null);
  const wins = traded.filter((r) => (r.r_multiple ?? 0) > 0).length;
  const w = wilson(wins, traded.length);
  return {
    signals: rows.length, traded: traded.length, wins, losses: traded.length - wins,
    winRate: w.p, winLo: w.lo, winHi: w.hi,
    avgR: mean(traded.map((r) => r.r_multiple!)), sumR: traded.reduce((a, r) => a + r.r_multiple!, 0),
    unfilled: rows.filter((r) => r.status === "unfilled").length, invalidated: rows.filter((r) => r.status === "invalidated").length,
  };
}

export function livePerformance(rows: ClosedSignal[]) {
  const group = (k: (r: ClosedSignal) => string) => {
    const m = new Map<string, ClosedSignal[]>();
    for (const r of rows) { const key = k(r); if (!m.has(key)) m.set(key, []); m.get(key)!.push(r); }
    return [...m.entries()].map(([key, rs]) => ({ key, ...agg(rs) })).sort((a, b) => b.traded - a.traded);
  };
  // deterioration: is the live win rate significantly BELOW what out-of-sample testing promised?
  const health = group((r) => `${r.strategy}|${r.timeframe}`).map((g) => {
    const rs = rows.filter((r) => `${r.strategy}|${r.timeframe}` === g.key && r.r_multiple != null);
    const exp = mean(rs.map((r) => r.expected_win ?? NaN).filter(Number.isFinite));
    const p = Number.isFinite(exp) && rs.length >= 10 ? binomLower(g.wins, rs.length, exp) : null;
    return { key: g.key, traded: rs.length, liveWin: g.winRate, expectedWin: exp, p, status: p == null ? "insufficient data" : p < 0.05 ? "deteriorating" : p < 0.2 ? "watch" : "in line" };
  });
  return {
    overall: agg(rows),
    byTimeframe: group((r) => r.timeframe), byHorizon: group((r) => r.horizon), byStrategy: group((r) => r.strategy),
    byRegime: group((r) => r.regime ?? "unknown"), byTier: group((r) => r.tier), bySide: group((r) => r.side),
    health,
  };
}
