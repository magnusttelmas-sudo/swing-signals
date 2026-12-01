import { q } from "@/lib/db";
import { livePerformance } from "@/lib/signals/performance";
import { f2, pct, sname } from "@/lib/format";
export const dynamic = "force-dynamic";

export default async function Performance() {
  const rows = await q<any>(`SELECT strategy, timeframe, horizon, tier, regime, side, status, r_multiple, version_id, (stats->>'winRate')::float expected_win, created_at FROM signals WHERE status NOT IN ('pending','open')`);
  const p = livePerformance(rows);
  const versions = await q<any>(`SELECT strategy, timeframe, oos_metrics FROM strategy_versions WHERE active`);
  const Tbl = ({ title, data }: { title: string; data: any[] }) => (
    <div className="panel"><div className="panel-h"><h3>{title}</h3></div><div className="panel-b tight">
      {data.length ? <table className="t"><thead><tr><th>Group</th><th className="r">Signals</th><th className="r">Traded</th><th className="r">W / L</th><th className="r">Win</th><th className="r">Avg R</th><th className="r">Σ R</th></tr></thead>
        <tbody>{data.map((d) => <tr key={d.key}><td>{d.key.includes("_") ? sname(d.key) : d.key}</td><td className="r">{d.signals}</td><td className="r">{d.traded}</td><td className="r">{d.wins} / {d.losses}</td><td className="r">{pct(d.winRate, 0)}</td><td className={`r ${d.avgR > 0 ? "up" : "down"}`}>{f2(d.avgR)}</td><td className={`r ${d.sumR > 0 ? "up" : "down"}`}>{f2(d.sumR, 1)}</td></tr>)}</tbody></table>
        : <div className="empty">No closed signals yet.</div>}
    </div></div>
  );
  const o = p.overall;
  return (
    <div className="stack">
      <div className="page-h"><h1>Performance tracking</h1><p>Every generated signal is scored against what the market actually did</p></div>
      <div className="grid g4">
        {[["Closed signals", o.signals], ["Traded (filled)", o.traded], ["Live win rate", `${pct(o.winRate, 0)} [${pct(o.winLo, 0)}–${pct(o.winHi, 0)}]`], ["Total R", f2(o.sumR, 1)], ["Correct / incorrect", `${o.wins} / ${o.losses}`], ["Avg R / trade", f2(o.avgR)], ["Unfilled", o.unfilled], ["Invalidated before entry", o.invalidated]].map(([l, v]) => (
          <div key={l as string} className="panel panel-b stat"><span className="l">{l}</span><span className="v">{v}</span></div>
        ))}
      </div>
      <div className="panel"><div className="panel-h"><h2>Strategy health — is live performance deteriorating?</h2></div>
        <div className="panel-b tight">{p.health.length ? (
          <table className="t"><thead><tr><th>Strategy · TF</th><th className="r">Live trades</th><th className="r">Live win</th><th className="r">Expected (OOS)</th><th className="r">p (worse)</th><th>Status</th></tr></thead>
            <tbody>{p.health.map((h) => { const [s, tf] = h.key.split("|"); return <tr key={h.key}><td>{sname(s)} · {tf}</td><td className="r">{h.traded}</td><td className="r">{pct(h.liveWin, 0)}</td><td className="r">{pct(h.expectedWin, 0)}</td><td className="r">{h.p != null ? h.p.toFixed(3) : "—"}</td><td><span className={`chip ${h.status === "deteriorating" ? "down" : h.status === "watch" ? "warn" : h.status === "in line" ? "up" : ""}`}>{h.status}</span></td></tr>; })}</tbody></table>
        ) : <div className="empty">Health checks start after 10 filled signals per strategy. Deteriorating strategies are automatically downgraded to tier C.</div>}</div>
      </div>
      <div className="grid g2">
        <Tbl title="By timeframe" data={p.byTimeframe} />
        <Tbl title="By horizon" data={p.byHorizon} />
        <Tbl title="By strategy" data={p.byStrategy} />
        <Tbl title="By market condition (regime)" data={p.byRegime} />
        <Tbl title="By tier" data={p.byTier} />
        <Tbl title="By side" data={p.bySide} />
      </div>
      <div className="panel"><div className="panel-h"><h2>Recent out-of-sample trend per strategy (last 30 walk-forward trades)</h2></div>
        <div className="panel-b tight"><table className="t"><thead><tr><th>Strategy</th><th>TF</th><th className="r">All OOS exp R</th><th className="r">Last 30 exp R</th><th className="r">Last 30 win</th><th>Trend</th></tr></thead>
          <tbody>{versions.map((v: any) => { const m = v.oos_metrics, r = m.recent; const worse = r && r.expR < m.expectancyR - 0.15; return <tr key={v.strategy + v.timeframe}><td>{sname(v.strategy)}</td><td>{v.timeframe}</td><td className="r">{f2(m.expectancyR)}</td><td className={`r ${r?.expR > 0 ? "up" : "down"}`}>{f2(r?.expR)}</td><td className="r">{pct(r?.winRate, 0)}</td><td>{r ? (worse ? <span className="chip warn">weakening</span> : <span className="chip">stable</span>) : "—"}</td></tr>; })}</tbody></table></div>
      </div>
    </div>
  );
}
