import { getAnalytics } from "@/lib/db";
import { latestPatterns } from "@/lib/jobs/common";
import { loadEvents } from "@/lib/data/store";
import RollingCorr from "@/components/RollingCorr";
import { f2, pct, utc, until } from "@/lib/format";
export const dynamic = "force-dynamic";

export default async function Macro() {
  const [m, ev, pats, upcoming] = await Promise.all([getAnalytics<any>("macro"), getAnalytics<any>("events"), latestPatterns(), loadEvents({ from: Date.now(), to: Date.now() + 45 * 864e5 })]);
  const rels: any[] = m?.value?.relationships ?? [], snap: any[] = m?.value?.snapshot ?? [];
  const seasonal = pats.filter((p: any) => p.family === "seasonal" && [1, 20].includes(p.horizon));
  return (
    <div className="stack">
      <div className="page-h"><h1>Macro &amp; events</h1><p>FRED data, lagged to publication to avoid look-ahead · weekly non-overlapping changes</p></div>
      {!snap.length && <div className="note warn">No macro data yet. Set FRED_API_KEY and run the research job.</div>}
      <div className="grid g4">
        {snap.map((s) => (
          <div key={s.id} className="panel panel-b stat">
            <span className="l">{s.name}</span>
            <span className="v">{f2(s.value, s.unit === "k" ? 0 : 2)}{s.unit === "%" ? "%" : ""}</span>
            <span className="muted" style={{ fontSize: 11 }}>{s.freq === "D" ? `20d ${s.chg20d > 0 ? "+" : ""}${f2(s.unit === "%" ? s.chg20d * 100 : s.chg20d, s.unit === "%" ? 0 : 2)}${s.unit === "%" ? "bp" : ""}` : `YoY ${f2(s.yoyPct, 1)}%`} · {s.date}</span>
          </div>
        ))}
      </div>
      <div className="panel">
        <div className="panel-h"><h2>Gold vs macro: measured relationships</h2></div>
        <div className="panel-b tight scroll">
          <table className="t">
            <thead><tr><th>Variable</th><th className="r">Corr (full)</th><th className="r">Corr (3y)</th><th className="r">Corr (1y)</th><th className="r">Beta (3y)</th><th>Predicts next 20d? (IS → OOS)</th></tr></thead>
            <tbody>{rels.map((r) => {
              const w = (l: string) => r.windows.find((x: any) => x.label === l);
              return (
                <tr key={r.id}><td><b>{r.name}</b></td>
                  {["Full sample", "Last 3y", "Last 1y"].map((l) => <td key={l} className={`r ${w(l)?.r > 0 ? "up" : "down"}`}>{f2(w(l)?.r)} <span className="muted">{w(l)?.p < 0.05 ? "*" : ""}</span></td>)}
                  <td className="r">{f2(w("Last 3y")?.beta, 2)} <span className="muted" style={{ fontSize: 10.5 }}>{w("Last 3y")?.betaUnit}</span></td>
                  <td className="wrap"><span className={`chip ${r.predictive.verdict.startsWith("Predictive") ? "up" : r.predictive.verdict.startsWith("IS") ? "warn" : ""}`}>{r.predictive.verdict}</span> <span className="muted mono" style={{ fontSize: 11 }}>r {f2(r.predictive.isR)} → {f2(r.predictive.oosR)} (n {r.predictive.isN}/{r.predictive.oosN})</span></td></tr>
              );
            })}</tbody>
          </table>
        </div>
        <div className="panel-b muted" style={{ fontSize: 11.5, borderTop: "1px solid var(--line)" }}>* p &lt; 0.05. Correlations describe how gold moved <i>alongside</i> each variable; only the predictive column tests whether a lagged change helped forecast gold.</div>
      </div>
      {rels.length > 0 && (
        <div className="panel"><div className="panel-h"><h2>Rolling 52-week correlation with gold</h2></div>
          <div className="panel-b"><RollingCorr series={rels.filter((r) => ["DFII10", "DTWEXBGS", "DXY", "T10YIE"].includes(r.id)).map((r) => ({ name: r.id, points: r.rolling }))} /></div></div>
      )}
      <div className="grid g2">
        <div className="panel"><div className="panel-h"><h2>Event study: gold around US releases</h2></div>
          <div className="panel-b tight"><table className="t">
            <thead><tr><th>Event</th><th className="r">n</th><th className="r">Avg |move|</th><th className="r">Normal day</th><th className="r">Ratio</th><th className="r">p</th><th className="r">Up days</th><th className="r">2h reaction</th></tr></thead>
            <tbody>{(ev?.value?.stats ?? []).map((s: any) => (
              <tr key={s.kind}><td><b>{s.kind}</b></td><td className="r">{s.n}</td><td className="r">{f2(s.dailyAbsMovePct)}%</td><td className="r muted">{f2(s.normalDailyAbsPct)}%</td><td className={`r ${s.dailyRatio > 1.2 ? "warn" : ""}`}>{f2(s.dailyRatio, 2)}×</td><td className="r">{f2(s.dailyP, 3)}</td><td className="r">{pct(s.pctUp, 0)}</td><td className="r">{s.hourly ? `${f2(s.hourly.ratio, 1)}× (n${s.hourly.n})` : "—"}</td></tr>
            ))}</tbody></table>
            {!ev?.value?.stats?.length && <div className="empty">Event study needs the calendar and daily history.</div>}
          </div>
          <div className="panel-b muted" style={{ fontSize: 11.5, borderTop: "1px solid var(--line)" }}>Consensus forecasts are not available from free sources, so this measures reaction size and direction, not the reaction to surprises.</div>
        </div>
        <div className="panel"><div className="panel-h"><h2>Calendar (next 45 days)</h2></div>
          <div className="panel-b tight scroll" style={{ maxHeight: 380 }}><table className="t"><tbody>{upcoming.map((e, i) => <tr key={i}><td><b>{e.kind}</b></td><td>{e.title}</td><td className="mono">{utc(e.ts)} UTC</td><td className="muted">{until(e.ts)}</td></tr>)}</tbody></table>
            {!upcoming.length && <div className="empty">No events loaded.</div>}</div></div>
      </div>
      <div className="panel"><div className="panel-h"><h2>Seasonality (tested, FDR-controlled)</h2></div>
        <div className="panel-b tight scroll" style={{ maxHeight: 360 }}><table className="t">
          <thead><tr><th>Calendar effect</th><th className="r">Horizon</th><th className="r">IS n</th><th className="r">IS excess</th><th className="r">q</th><th className="r">OOS mean</th><th>Status</th></tr></thead>
          <tbody>{seasonal.sort((a: any, b: any) => a.stats.q - b.stats.q).map((p: any, i: number) => <tr key={i}><td>{p.name}</td><td className="r">{p.horizon}d</td><td className="r">{p.stats.is.n}</td><td className={`r ${p.stats.is.excess > 0 ? "up" : "down"}`}>{pct(p.stats.is.excess, 2)}</td><td className="r">{f2(p.stats.q, 3)}</td><td className="r">{pct(p.stats.oos.meanRet, 2)}</td><td><span className={`chip ${p.status === "validated" ? "up" : ""}`}>{p.status.replace("_", " ")}</span></td></tr>)}</tbody></table>
          {!seasonal.length && <div className="empty">Run research to test calendar effects.</div>}</div></div>
      <div className="panel panel-b">
        <b>Not integrated</b>
        <ul className="facts">
          <li>Central-bank gold purchases &amp; gold ETF flows — the World Gold Council publishes these, but there is no free API; they would need a manual CSV import.</li>
          <li>Economic consensus forecasts (surprise data) — paid feeds only.</li>
          <li>Geopolitical risk — the headline feed (GDELT) is shown for context on the Analyst page but is not used in any statistic or signal.</li>
        </ul>
      </div>
    </div>
  );
}
