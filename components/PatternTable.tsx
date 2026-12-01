"use client";
import { useMemo, useState } from "react";
const p = (x: any, d = 1) => (typeof x === "number" && Number.isFinite(x) ? (x * 100).toFixed(d) + "%" : "—");
const ST: Record<string, string> = { validated: "up", promising: "gold", failed_oos: "warn", rejected: "", insufficient: "" };

export default function PatternTable({ rows }: { rows: any[] }) {
  const [tf, setTf] = useState("all"); const [st, setSt] = useState("validated+"); const [fam, setFam] = useState("all");
  const fams = [...new Set(rows.map((r) => r.family))].sort();
  const view = useMemo(() => rows.filter((r) => (tf === "all" || r.timeframe === tf) && (fam === "all" || r.family === fam) &&
    (st === "all" || (st === "validated+" ? ["validated", "promising", "failed_oos"].includes(r.status) : r.status === st)))
    .sort((a, b) => a.stats.q - b.stats.q), [rows, tf, st, fam]);
  return (
    <div className="stack">
      <div className="row">
        <select className="input" value={tf} onChange={(e) => setTf(e.target.value)}><option value="all">All timeframes</option>{["1day", "4h", "1h"].map((t) => <option key={t}>{t}</option>)}</select>
        <select className="input" value={st} onChange={(e) => setSt(e.target.value)}><option value="validated+">Significant in-sample</option><option value="validated">Validated only</option><option value="rejected">Rejected</option><option value="insufficient">Insufficient data</option><option value="all">All</option></select>
        <select className="input" value={fam} onChange={(e) => setFam(e.target.value)}><option value="all">All families</option>{fams.map((f) => <option key={f}>{f}</option>)}</select>
        <span className="muted">{view.length} of {rows.length} tests</span>
      </div>
      <div className="scroll">
        <table className="t">
          <thead><tr><th>Pattern</th><th>TF</th><th className="r">Horizon</th><th>Dir</th><th>Status</th><th className="r">IS n</th><th className="r">IS excess</th><th className="r">q (FDR)</th><th className="r">OOS n</th><th className="r">OOS mean</th><th className="r">OOS hit vs base</th><th>Now</th></tr></thead>
          <tbody>{view.map((r, i) => (
            <tr key={i}><td className="wrap" style={{ minWidth: 220 }}>{r.name}<div className="muted" style={{ fontSize: 11 }}>{r.family}</div></td><td>{r.timeframe}</td><td className="r">{r.horizon}</td>
              <td className={r.direction === "long" ? "up" : "down"}>{r.direction}</td><td><span className={`chip ${ST[r.status]}`}>{r.status.replace("_", " ")}</span>{r.stats.tradeable && <span className="chip up" style={{ marginLeft: 4 }}>beats costs</span>}</td>
              <td className="r">{r.stats.is.n}</td><td className="r">{p(r.stats.is.excess, 2)}</td><td className="r">{r.stats.q.toFixed(3)}</td><td className="r">{r.stats.oos.n}</td>
              <td className="r">{p(r.stats.oos.meanRet, 2)}</td><td className="r">{p(r.stats.oos.hit, 0)} / {p(r.stats.oos.baseHit, 0)}</td><td>{r.active_now ? <span className="chip gold">active</span> : ""}</td></tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}
