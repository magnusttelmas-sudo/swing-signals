export const f2 = (x: unknown, d = 2) => (typeof x === "number" && Number.isFinite(x) ? x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");
export const pct = (x: unknown, d = 1) => (typeof x === "number" && Number.isFinite(x) ? `${(x * 100).toFixed(d)}%` : "—");
export const sgn = (x: unknown, d = 2) => (typeof x === "number" && Number.isFinite(x) ? `${x > 0 ? "+" : ""}${x.toFixed(d)}` : "—");
export const cls = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? (x > 0 ? "up" : x < 0 ? "down" : "") : "");
export function utc(t: number | string | Date | null | undefined, withTime = true) {
  if (t == null) return "—";
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return "—";
  const s = d.toISOString();
  return withTime ? `${s.slice(0, 10)} ${s.slice(11, 16)}` : s.slice(0, 10);
}
export function ago(t: number | string | Date | null | undefined) {
  if (t == null) return "—";
  const m = (Date.now() - new Date(t).getTime()) / 60000;
  if (m < 1) return "just now";
  if (m < 60) return `${Math.round(m)}m ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}
export function until(t: number | string | Date) {
  const m = (new Date(t).getTime() - Date.now()) / 60000;
  if (m < 0) return "passed";
  if (m < 60) return `in ${Math.round(m)}m`;
  if (m < 48 * 60) return `in ${Math.round(m / 60)}h`;
  return `in ${Math.round(m / 1440)}d`;
}
export const STRAT_NAMES: Record<string, string> = {
  trend_pullback: "Trend pullback", donchian_breakout: "Donchian breakout", rsi2_reversion: "RSI(2) reversion",
  bb_squeeze: "Squeeze breakout", false_breakout: "False-breakout fade", ema_cross: "EMA cross", macro_tailwind: "Macro tailwind", session_breakout: "London breakout",
};
export const sname = (id: string) => STRAT_NAMES[id] ?? id;
