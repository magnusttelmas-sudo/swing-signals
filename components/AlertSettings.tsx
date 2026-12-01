"use client";
import { useEffect, useState } from "react";

const KINDS: [string, string][] = [["signal", "Buy / sell signals"], ["level", "Approaching key support / resistance"], ["breakout", "Breakouts & reversals"], ["invalidation", "Signal invalidated / conflicts"], ["volatility", "Volatility spikes"], ["event", "Upcoming macro events"], ["outcome", "Signal hit target / stop"], ["system", "System & strategy changes"]];

function b64ToU8(s: string) { const p = "=".repeat((4 - (s.length % 4)) % 4); const r = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(r, (c) => c.charCodeAt(0)); }

export default function AlertSettings({ initial, vapid, emailConfigured, telegram }: { initial: any; vapid: string; emailConfigured: boolean; telegram: boolean }) {
  const [s, setS] = useState(initial);
  const [saved, setSaved] = useState<string | null>(null);
  const [push, setPush] = useState<"unsupported" | "off" | "on" | "denied">("off");
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return setPush("unsupported");
    if (Notification.permission === "denied") return setPush("denied");
    navigator.serviceWorker.getRegistration().then((r) => r?.pushManager.getSubscription()).then((sub) => setPush(sub ? "on" : "off"));
  }, []);
  async function save(next = s) { setS(next); const r = await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ alerts: next }) }); setSaved(r.ok ? "Saved" : "Save failed"); setTimeout(() => setSaved(null), 1500); }
  async function enablePush() {
    if (!vapid) return alert("Push is not configured on the server (VAPID keys missing).");
    const reg = await navigator.serviceWorker.register("/sw.js");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") return setPush("denied");
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(vapid) });
    await fetch("/api/push/subscribe", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
    setPush("on");
  }
  async function disablePush() {
    const reg = await navigator.serviceWorker.getRegistration(); const sub = await reg?.pushManager.getSubscription();
    if (sub) { await fetch("/api/push/subscribe", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) }); await sub.unsubscribe(); }
    setPush("off");
  }
  async function connectTelegram() { const r = await fetch("/api/telegram", { method: "POST" }); const j = await r.json(); setSaved(j.message); if (j.ok) setTimeout(() => location.reload(), 1200); }
  async function test() { const r = await fetch("/api/push/test", { method: "POST" }); const j = await r.json(); setSaved(j.delivered ? "Test sent" : `Not sent: ${j.reason ?? "check config"}`); }
  const set = (path: string[], v: any) => { const n = structuredClone(s); let o = n; for (const k of path.slice(0, -1)) o = o[k]; o[path[path.length - 1]] = v; save(n); };
  return (
    <div className="stack">
      <div className="row between">
        <div className="row">
          {push === "on" ? <button className="btn" onClick={disablePush}>Disable browser push on this device</button> : push === "unsupported" ? <span className="note">This browser does not support web push. On iPhone/iPad: Share → Add to Home Screen, then open Aurum from the home screen.</span> : push === "denied" ? <span className="note warn">Notifications are blocked for this site in browser settings.</span> : <button className="btn primary" onClick={enablePush}>Enable browser push on this device</button>}
          <button className="btn" onClick={test}>Send test</button>
        </div>
        {saved && <span className="chip gold">{saved}</span>}
      </div>
      <div className="grid g2">
        <div className="stack">
          <b>Channels</b>
          <label className="check"><input type="checkbox" checked={s.push} onChange={(e) => set(["push"], e.target.checked)} />Browser push</label>
          <label className="check"><input type="checkbox" checked={s.email} onChange={(e) => set(["email"], e.target.checked)} />Email {emailConfigured ? "" : <span className="muted">(server email not configured)</span>}</label>
          <label className="check"><input type="checkbox" checked={s.telegram ?? true} onChange={(e) => set(["telegram"], e.target.checked)} />Telegram direct message {telegram ? <span className="chip up">connected</span> : null}</label>
          {telegram && <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={async () => { const r = await fetch("/api/telegram/brief", { method: "POST" }); setSaved((await r.json()).message); }}>Send briefing now</button>}
          {!telegram && (
            <div className="note">
              <b>Get alerts as a Telegram message</b>
              <ol className="facts" style={{ margin: "6px 0" }}>
                <li>In Telegram, open <b>@BotFather</b> → send <span className="mono">/newbot</span> → pick any name → copy the token.</li>
                <li>Paste it in Settings → API keys → <i>Telegram bot token</i> → Save.</li>
                <li>Open your new bot in Telegram and press <b>Start</b>, then click Connect.</li>
              </ol>
              <button className="btn sm primary" onClick={connectTelegram}>Connect Telegram</button>
            </div>
          )}
          <b style={{ marginTop: 8 }}>Alert types</b>
          {KINDS.map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={s.kinds[k]} onChange={(e) => set(["kinds", k], e.target.checked)} />{l}</label>)}
        </div>
        <div className="stack">
          <b>Horizons</b>
          {[["intraday", "Scalp / intraday (15m, 1h)"], ["short", "Short-term 1–3 days (4h)"], ["swing", "Swing 1–4 weeks (daily)"]].map(([k, l]) => <label key={k} className="check"><input type="checkbox" checked={s.horizons[k]} onChange={(e) => set(["horizons", k], e.target.checked)} />{l}</label>)}
          <div className="field" style={{ marginTop: 8 }}><label>Minimum signal quality</label>
            <select className="input" value={s.minTier} onChange={(e) => set(["minTier"], e.target.value)}><option value="A">Tier A only (CI lower bound beats break-even)</option><option value="B">Tier B and above</option><option value="C">Everything (noisy)</option></select></div>
          <div className="row">
            <div className="field" style={{ width: 130 }}><label>Max alerts / 24h</label><input className="input num" type="number" value={s.maxPerDay} onChange={(e) => set(["maxPerDay"], +e.target.value)} /></div>
            <div className="field" style={{ width: 140 }}><label>Event lead (hours)</label><input className="input num" type="number" value={s.eventLeadHours} onChange={(e) => set(["eventLeadHours"], +e.target.value)} /></div>
            <div className="field" style={{ width: 140 }}><label>Vol spike × normal</label><input className="input num" type="number" step="0.5" value={s.volSpikeMultiple} onChange={(e) => set(["volSpikeMultiple"], +e.target.value)} /></div>
            <div className="field" style={{ width: 150 }}><label>Level cooldown (h)</label><input className="input num" type="number" value={s.levelCooldownHours} onChange={(e) => set(["levelCooldownHours"], +e.target.value)} /></div>
          </div>
          <label className="check"><input type="checkbox" checked={!!s.quietHoursUtc} onChange={(e) => set(["quietHoursUtc"], e.target.checked ? [22, 6] : null)} />Quiet hours 22:00–06:00 UTC (high-severity still delivered)</label>
        </div>
      </div>
    </div>
  );
}
