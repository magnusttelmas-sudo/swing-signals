import { q } from "@/lib/db";
import { dataStatus } from "@/lib/data/store";
import { getRiskSettings, getCosts } from "@/lib/notify/settings";
import RiskCosts from "@/components/RiskCosts";
import SetupRunner from "@/components/SetupRunner";
import { utc, ago } from "@/lib/format";
import { env } from "@/lib/config";
import { secret } from "@/lib/secrets";
import ApiKeys from "@/components/ApiKeys";
export const dynamic = "force-dynamic";

export default async function Settings() {
  const [st, jobs, runs, risk, costs, macro, ev] = await Promise.all([
    dataStatus(), q<any>(`SELECT * FROM job_log ORDER BY id DESC LIMIT 25`), q<any>(`SELECT id, status, started_at, finished_at, summary->'patterns' p FROM research_runs ORDER BY id DESC LIMIT 5`),
    getRiskSettings(), getCosts(), q<any>(`SELECT series_id, count(*)::int n, max(date) last, min(source) source FROM macro_series GROUP BY series_id ORDER BY 1`), q<any>(`SELECT count(*)::int n, max(ts) last FROM events`),
  ]);
  const s = { twelvedata: await secret("twelvedata", "TWELVEDATA_API_KEY"), fred: await secret("fred", "FRED_API_KEY"), anthropic: await secret("anthropic", "ANTHROPIC_API_KEY"), resend: await secret("resend", "RESEND_API_KEY"), email_to: await secret("email_to", "ALERT_EMAIL_TO"), telegram_token: await secret("telegram_token", "TELEGRAM_BOT_TOKEN") };
  const mask = (v: string) => (v ? `set · …${v.slice(-4)}` : "");
  const keyState = { twelvedata: mask(s.twelvedata), fred: mask(s.fred), anthropic: mask(s.anthropic), resend: mask(s.resend), telegram_token: mask(s.telegram_token), email_to: s.email_to ? `set · ${s.email_to.replace(/^(.).*(@.*)$/, "$1…$2")}` : "" };
  const keys: [string, boolean, string][] = [
    ["Twelve Data key", !!s.twelvedata, "prices (required)"], ["FRED key", !!s.fred, "macro & calendar"],
    ["Email (Resend or SMTP + recipient)", !!s.email_to && (!!s.resend || !!env.smtpUrl()), "email alerts"], ["Anthropic key", !!s.anthropic, "optional LLM narrative"],
    ["Login password, session key, cron key, push keys", true, "managed automatically"],
  ];
  return (
    <div className="stack">
      <div className="page-h"><h1>Settings &amp; data</h1><p>Secrets are read server-side only and never sent to the browser</p></div>
      <div className="panel"><div className="panel-h"><h2>API keys</h2><span className="muted">stored in your database, never shown again</span></div><div className="panel-b"><ApiKeys state={keyState} /></div></div>
      <div className="panel"><div className="panel-h"><h2>Data setup</h2><span className="muted">loads history and runs every test</span></div><div className="panel-b"><SetupRunner /></div></div>
      <div className="panel"><div className="panel-h"><h2>Risk &amp; costs</h2></div><div className="panel-b"><RiskCosts risk={risk} costs={costs} /></div></div>
      <div className="grid g2">
        <div className="panel"><div className="panel-h"><h2>Market data status</h2></div>
          <div className="panel-b tight"><table className="t"><thead><tr><th>TF</th><th className="r">Bars</th><th>From</th><th>Last bar (UTC)</th><th>Source</th><th>State</th></tr></thead>
            <tbody>{st.map((s) => <tr key={s.tf}><td>{s.tf}</td><td className="r">{s.count.toLocaleString()}</td><td className="mono">{utc(s.first, false)}</td><td className="mono">{utc(s.last)}</td><td className="wrap" style={{ fontSize: 11 }}>{s.sources.join(", ") || "—"}</td>
              <td>{!s.count ? <span className="chip down">no data</span> : s.stale ? <span className="chip warn">stale</span> : <span className="chip up">fresh</span>}</td></tr>)}</tbody></table></div>
          <div className="panel-b muted" style={{ fontSize: 11.5, borderTop: "1px solid var(--line)" }}>Spot XAU/USD has no centralised volume, so volume is stored as unavailable. Weekends are closed; staleness is not flagged then.</div>
        </div>
        <div className="panel"><div className="panel-h"><h2>Configuration</h2></div>
          <div className="panel-b"><ul className="clean">{keys.map(([k, ok, why]) => <li key={k} className="row between"><span><span className="mono">{k}</span> <span className="muted">· {why}</span></span><span className={`chip ${ok ? "up" : "warn"}`}>{ok ? "set" : "missing"}</span></li>)}</ul></div>
          <div className="panel-h" style={{ borderTop: "1px solid var(--line)" }}><h2>Macro series</h2><span className="muted">{ev[0]?.n ?? 0} calendar events</span></div>
          <div className="panel-b tight"><table className="t"><tbody>{macro.map((m: any) => <tr key={m.series_id}><td className="mono">{m.series_id}</td><td className="r">{m.n}</td><td className="mono">{String(m.last).slice(0, 10)}</td><td className="muted">{m.source}</td></tr>)}</tbody></table>
            {!macro.length && <div className="empty">No macro data yet.</div>}</div>
        </div>
      </div>
      <div className="grid g2">
        <div className="panel"><div className="panel-h"><h2>Job log</h2></div>
          <div className="panel-b tight scroll" style={{ maxHeight: 380 }}><table className="t"><tbody>{jobs.map((j: any) => <tr key={j.id}><td>{j.job}</td><td className="mono">{utc(j.started_at)}</td><td className="muted">{ago(j.started_at)}</td><td>{j.ok == null ? <span className="chip">running</span> : j.ok ? <span className="chip up">ok</span> : <span className="chip down" title={j.message}>failed</span>}</td><td className="wrap mono muted" style={{ fontSize: 10.5, maxWidth: 320 }}>{String(j.message ?? "").slice(0, 160)}</td></tr>)}</tbody></table>
            {!jobs.length && <div className="empty">No jobs have run yet.</div>}</div></div>
        <div className="panel"><div className="panel-h"><h2>Research runs</h2></div>
          <div className="panel-b tight"><table className="t"><tbody>{runs.map((r: any) => <tr key={r.id}><td>#{r.id}</td><td>{r.status}</td><td className="mono">{utc(r.finished_at ?? r.started_at)}</td><td className="wrap mono muted" style={{ fontSize: 10.5 }}>{r.p ? Object.entries(r.p).map(([tf, v]: any) => `${tf}: ${v.validated}/${v.tested} validated`).join(" · ") : ""}</td></tr>)}</tbody></table>
            {!runs.length && <div className="empty">Never run.</div>}</div></div>
      </div>
    </div>
  );
}
