import { q, q1, getAnalytics } from "./db";

export async function snapshot() {
  try {
    const s = (await getAnalytics<any>("snapshot"))?.value ?? null;
    const a = await q1<any>(`SELECT bias, (payload->>'score')::int AS score FROM assessments ORDER BY id DESC LIMIT 1`);
    const u = await q1<{ n: number }>(`SELECT count(*)::int n FROM alerts WHERE NOT read AND severity <> 'low'`);
    return s ? { ...s, bias: a?.bias ?? null, score: a?.score ?? null, unread: u?.n ?? 0 } : { price: null, priceTs: null, changePct: null, dayHigh: null, dayLow: null, bias: a?.bias ?? null, score: a?.score ?? null, unread: u?.n ?? 0 };
  } catch {
    return null;
  }
}
export async function latestAssessment() {
  return q1<any>(`SELECT id, created_at, bias, payload, narrative, narrative_source FROM assessments ORDER BY id DESC LIMIT 1`);
}
export async function activeSignals() {
  return q<any>(`SELECT *, extract(epoch from bar_ts)*1000 AS bar_ms FROM signals WHERE status IN ('pending','open') ORDER BY CASE tier WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END, created_at DESC`);
}
export async function recentAlerts(n = 50) {
  return q<any>(`SELECT * FROM alerts ORDER BY id DESC LIMIT $1`, [n]);
}
