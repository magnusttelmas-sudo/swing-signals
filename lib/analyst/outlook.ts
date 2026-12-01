// "Next 2 hours" and "Today" verdicts, rebuilt from the latest bars on every request.
// Rules-based range read (labelled as such in the UI); the bot's tested signals still take priority.
import { q1 } from "../db";
import { loadBars } from "../data/store";

type B = { t: number; h: number; l: number; c: number };
export interface OutlookInput {
  now: number; price: number; h1: B[]; trend: { daily?: string; h4?: string; h1?: string } | null;
  trade: { id: number; side: string; horizon: string; timeframe: string; stop: number; target: number } | null;
  events: { ts: number; title: string }[];
}

const f = (x: number) => x.toFixed(2);
function session(h: number) {
  if (h >= 21 || h < 7) return "Asian session — usually quiet, ranges hold";
  if (h < 12) return "London session — moves pick up";
  if (h < 16) return "London/New York overlap — busiest hours";
  return "New York afternoon — momentum fades into the close";
}

export function buildOutlook(x: OutlookInput) {
  const closed = x.h1.filter((b) => b.t + 36e5 <= x.now).slice(-6); // last 6 finished hourly candles
  const hi = Math.max(...closed.map((b) => b.h)), lo = Math.min(...closed.map((b) => b.l)), size = hi - lo, mid = (hi + lo) / 2;
  const t = x.trend ?? {};
  const lean = t.daily === "down" && t.h4 === "down" ? "short" : t.daily === "up" && t.h4 === "up" ? "long" : null;
  const where = x.price > hi ? "above the range" : x.price < lo ? "below the range" : x.price > mid ? "upper half of the range" : "lower half of the range";
  const soon = x.events.filter((e) => e.ts > x.now && e.ts - x.now < 24 * 36e5).sort((a, b) => a.ts - b.ts)[0] ?? null;
  const verySoon = soon && soon.ts - x.now < 2 * 36e5;
  const triggers = [
    { side: "SHORT", when: `1h candle closes below ${f(lo)}`, stop: f(mid), targets: `${f(lo - size)}, then ${f(lo - 2 * size)}`, against: lean === "long" },
    { side: "BUY", when: `1h candle closes above ${f(hi)}`, stop: f(mid), targets: `${f(hi + size)}, then ${f(hi + 2 * size)}`, against: lean === "short" },
  ];
  const tr = x.trade, trAct = tr ? `HOLD ${tr.side === "long" ? "BUY" : "SHORT"} #${tr.id}` : null;
  const trLine = tr ? `Stay in #${tr.id} (${tr.timeframe}): stop ${f(tr.stop)}, target ${f(tr.target)}.` : "";
  return {
    updated: x.now, price: x.price, range: { lo, hi },
    next2h: {
      action: verySoon ? "WAIT" : trAct ?? (x.price > hi ? "BUY bias" : x.price < lo ? "SHORT bias" : "WAIT"),
      why: verySoon ? `${soon!.title} in ${Math.round((soon!.ts - x.now) / 6e4)} min — don't open new trades before it.`
        : `${trLine ? trLine + " " : ""}Price ${f(x.price)} is in the ${where} ${f(lo)}–${f(hi)}. ${session(new Date(x.now).getUTCHours())}.`,
    },
    today: {
      action: trAct ?? (lean ? `WAIT · lean ${lean.toUpperCase()}` : "WAIT"),
      why: `Trend: daily ${t.daily ?? "?"}, 4h ${t.h4 ?? "?"}, 1h ${t.h1 ?? "?"}. ${trLine || "No proven setup — act only on a break of the range."}`,
    },
    triggers, event: soon,
  };
}

export async function outlook() {
  const now = Date.now();
  const [h1, m1, a, trade] = await Promise.all([
    loadBars("1h", { limit: 12 }), loadBars("1min", { limit: 1 }),
    q1<any>(`SELECT payload FROM assessments ORDER BY id DESC LIMIT 1`),
    q1<any>(`SELECT id, side, horizon, timeframe, stop, target FROM signals WHERE status IN ('pending','open') ORDER BY created_at LIMIT 1`),
  ]);
  if (h1.length < 7) return null;
  const events = (a?.payload?.catalysts ?? []).map((c: any) => ({ ts: c.ts, title: c.title }));
  return buildOutlook({ now, price: m1[0]?.c ?? h1[h1.length - 1].c, h1, trend: a?.payload?.trend ?? null, trade, events });
}
