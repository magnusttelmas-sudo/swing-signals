import { recentAlerts } from "@/lib/queries";
import { getAlertSettings } from "@/lib/notify/settings";
import AlertSettings from "@/components/AlertSettings";
import MarkRead from "@/components/MarkRead";
import { utc, ago } from "@/lib/format";
import { env } from "@/lib/config";
import { secret, vapidKeys } from "@/lib/secrets";
export const dynamic = "force-dynamic";

export default async function Alerts() {
  const [alerts, settings] = await Promise.all([recentAlerts(200), getAlertSettings()]);
  const emailOk = !!(await secret("email_to", "ALERT_EMAIL_TO")) && (!!(await secret("resend", "RESEND_API_KEY")) || !!env.smtpUrl());
  const vapid = (await vapidKeys()).publicKey;
  const telegram = !!(await secret("telegram_chat", "TELEGRAM_CHAT_ID"));
  return (
    <div className="stack">
      <div className="page-h"><h1>Alerts centre</h1><p>Everything is logged; only alerts passing your filters are pushed or emailed</p></div>
      <div className="panel"><div className="panel-h"><h2>Notification settings</h2></div><div className="panel-b"><AlertSettings initial={settings} vapid={vapid} emailConfigured={emailOk} telegram={telegram} /></div></div>
      <div className="panel">
        <div className="panel-h"><h2>History</h2><MarkRead /></div>
        <div className="panel-b tight scroll" style={{ maxHeight: 700 }}>
          {alerts.length ? (
            <table className="t"><thead><tr><th>Time (UTC)</th><th>Type</th><th>Alert</th><th>Delivery</th></tr></thead>
              <tbody>{alerts.map((a: any) => {
                const d = a.delivered ?? {};
                const del = d.suppressed ? <span className="muted" title={d.suppressed.join("; ")}>logged only</span> : <span>{d.push ? `push ${d.push.sent ?? 0}` : ""}{d.email ? ` · email ${d.email.ok ? "✓" : "✗"}` : ""}</span>;
                return (
                  <tr key={a.id} style={{ opacity: a.severity === "low" ? 0.6 : 1 }}>
                    <td className="mono">{utc(a.created_at)}<div className="muted" style={{ fontSize: 10.5 }}>{ago(a.created_at)}</div></td>
                    <td><span className={`chip ${a.severity === "high" ? "gold" : ""}`}>{a.kind}</span>{!a.read && a.severity !== "low" && <span className="dot live" style={{ marginLeft: 6 }} />}</td>
                    <td className="wrap"><b>{a.title}</b><div className="dim mono" style={{ whiteSpace: "pre-wrap", fontSize: 11.5 }}>{a.body}</div></td>
                    <td className="wrap" style={{ fontSize: 11.5 }}>{del}</td>
                  </tr>
                );
              })}</tbody></table>
          ) : <div className="empty">No alerts yet.</div>}
        </div>
      </div>
    </div>
  );
}
