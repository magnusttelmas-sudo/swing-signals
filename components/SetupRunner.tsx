"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

const STEPS: { job: string; part?: string; label: string }[] = [
  { job: "backfill", part: "1day", label: "Daily history (to 2004)" },
  { job: "backfill", part: "1h", label: "Hourly history (5 years) + 4h" },
  { job: "backfill", part: "15min", label: "15-minute history (~16 months)" },
  { job: "backfill", part: "5min", label: "5-minute history (3 months)" },
  { job: "backfill", part: "1min", label: "1-minute recent" },
  { job: "research", label: "Research: macro, calendar, patterns, walk-forward tests" },
  { job: "tick", label: "First live update (prices, signals, alerts)" },
];

export default function SetupRunner() {
  const router = useRouter();
  const [log, setLog] = useState<{ label: string; state: "wait" | "run" | "ok" | "err"; msg?: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  // stop the sequence when the user leaves the page (otherwise it keeps running unseen and can double up)
  useEffect(() => () => { alive.current = false; }, []);
  async function runAll(from = 0) {
    setBusy(true);
    const L = STEPS.map((s, i) => ({ label: s.label, state: (i < from ? "ok" : "wait") as any, msg: i < from ? "skipped" : undefined }));
    setLog([...L]);
    for (let i = from; i < STEPS.length; i++) {
      if (!alive.current) return;
      L[i].state = "run"; setLog([...L]);
      try {
        const r = await fetch("/api/admin/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(STEPS[i]) });
        const j = await r.json().catch(() => ({ ok: false, message: r.statusText }));
        L[i].state = j.ok ? "ok" : "err"; L[i].msg = j.message; setLog([...L]);
        if (!j.ok) break;
      } catch (e: any) { L[i].state = "err"; L[i].msg = e.message; setLog([...L]); break; }
      // free Twelve Data plan: 8 credits per minute → pause between history steps
      if (STEPS[i].job === "backfill" && i + 1 < STEPS.length) { L[i].msg += " · waiting 60s for the API rate limit…"; setLog([...L]); await new Promise((r) => setTimeout(r, 61_000)); }
    }
    setBusy(false);
    router.refresh();
  }
  return (
    <div className="stack">
      <div className="row">
        <button className="btn primary" disabled={busy} onClick={() => runAll(0)}>{busy ? "Running… keep this tab open" : "Load history & run research"}</button>
        <button className="btn" disabled={busy} onClick={() => runAll(5)}>Research only</button>
        <span className="muted">First run takes ~8–12 minutes (Twelve Data free plan: 8 requests/minute). Safe to re-run.</span>
      </div>
      {log.length > 0 && (
        <ul className="clean">{log.map((l, i) => (
          <li key={i} className="row between"><span>{l.label}<div className="muted mono" style={{ fontSize: 11 }}>{l.msg}</div></span>
            <span className={`chip ${l.state === "ok" ? "up" : l.state === "err" ? "down" : l.state === "run" ? "gold" : ""}`}>{l.state === "run" ? "running" : l.state === "wait" ? "queued" : l.state}</span></li>
        ))}</ul>
      )}
    </div>
  );
}
