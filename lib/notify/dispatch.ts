// Every alert is logged (Alerts centre). Delivery by push/email is gated to avoid noise:
// per-kind & per-horizon switches, minimum signal tier, quiet hours, a daily cap, and dedupe keys.
import { q, q1 } from "../db";
import { getAlertSettings, type AlertKind } from "./settings";
import { sendEmail, sendPush, sendTelegram } from "./channels";

export interface AlertInput {
  kind: AlertKind; severity: "high" | "medium" | "low";
  title: string; body: string; dedupeKey: string;
  horizon?: string; tier?: string; url?: string; payload?: unknown;
}
const TIER_RANK: Record<string, number> = { A: 3, B: 2, C: 1 };

export async function raiseAlert(a: AlertInput, opts: { forceDeliver?: boolean } = {}) {
  const row = await q1<{ id: number }>(
    `INSERT INTO alerts(kind,severity,title,body,payload,dedupe_key) VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(dedupe_key) DO NOTHING RETURNING id`,
    [a.kind, a.severity, a.title, a.body, JSON.stringify({ ...(a.payload as object), horizon: a.horizon, tier: a.tier, url: a.url }), a.dedupeKey],
  );
  if (!row) return { created: false, delivered: false, reason: "duplicate" };
  const s = await getAlertSettings();
  const reasons: string[] = [];
  if (!opts.forceDeliver) {
    if (!s.kinds[a.kind]) reasons.push(`kind ${a.kind} muted`);
    if (a.horizon && !(s.horizons as any)[a.horizon]) reasons.push(`horizon ${a.horizon} muted`);
    if (a.tier && TIER_RANK[a.tier] < TIER_RANK[s.minTier]) reasons.push(`tier ${a.tier} below minimum ${s.minTier}`);
    if (a.severity === "low" && a.kind !== "signal") reasons.push("low severity: logged only");
    // BUY/SELL calls and trade exits are the point of the app: never held back by quiet hours or the daily cap
    const trade = a.kind === "signal" || a.kind === "outcome";
    if (s.quietHoursUtc && !trade) {
      const h = new Date().getUTCHours(), [qa, qb] = s.quietHoursUtc;
      const inQuiet = qa <= qb ? h >= qa && h < qb : h >= qa || h < qb;
      if (inQuiet && a.severity !== "high") reasons.push("quiet hours");
    }
    const sent = await q1<{ n: number }>(`SELECT count(*)::int n FROM alerts WHERE created_at > now() - interval '24 hours' AND (delivered ? 'push' OR delivered ? 'email')`);
    if (!trade && (sent?.n ?? 0) >= s.maxPerDay) reasons.push("daily cap reached");
  }
  if (reasons.length) {
    await q(`UPDATE alerts SET delivered=$2 WHERE id=$1`, [row.id, JSON.stringify({ suppressed: reasons })]);
    return { created: true, delivered: false, reason: reasons.join("; ") };
  }
  const msg = { title: a.title, body: a.body, url: a.url ?? "/alerts", tag: a.dedupeKey.slice(0, 60) };
  const delivered: Record<string, unknown> = {};
  if (s.push || opts.forceDeliver) delivered.push = await sendPush(msg);
  if (s.email || opts.forceDeliver) delivered.email = await sendEmail(msg);
  if (s.telegram || opts.forceDeliver) delivered.telegram = await sendTelegram(msg);
  await q(`UPDATE alerts SET delivered=$2 WHERE id=$1`, [row.id, JSON.stringify(delivered)]);
  return { created: true, delivered: true, detail: delivered };
}
