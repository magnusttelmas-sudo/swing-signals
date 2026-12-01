"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
const FIELDS: [string, string, string][] = [
  ["twelvedata", "Twelve Data API key", "required · twelvedata.com → Dashboard → API Keys"],
  ["fred", "FRED API key", "free · fred.stlouisfed.org → My Account → API Keys"],
  ["email_to", "Alert email address", "optional"],
  ["resend", "Resend API key", "optional · for email alerts"],
  ["anthropic", "Anthropic API key", "optional · Claude-written analyst note"],
  ["telegram_token", "Telegram bot token", "optional · from @BotFather, for direct messages"],
];
export default function ApiKeys({ state }: { state: Record<string, string> }) {
  const r = useRouter();
  const [v, setV] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  async function save() {
    const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x.trim() !== ""));
    if (!Object.keys(body).length) return;
    const res = await fetch("/api/secrets", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({ errors: ["Save failed"] }));
    const ok = (j.saved ?? []).length ? `Saved: ${j.saved.join(", ")}. ` : "";
    setMsg(ok + (j.errors ?? []).join(" · ")); setV({}); r.refresh();
  }
  return (
    <div className="stack">
      <div className="grid g2">
        {FIELDS.map(([k, l, hint]) => (
          <div key={k} className="field"><label>{l} {state[k] ? <span className="chip up" style={{ marginLeft: 6 }}>{state[k]}</span> : null}</label>
            <input className="input mono" type={k === "email_to" ? "email" : "password"} autoComplete="off" placeholder={state[k] ? "leave empty to keep" : hint} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>
        ))}
      </div>
      <div className="row"><button className="btn primary" onClick={save}>Save keys</button>{msg && <span className={`note ${msg.includes("rejected") || msg.includes("failed") ? "bad" : ""}`}>{msg}</span>}</div>
    </div>
  );
}
