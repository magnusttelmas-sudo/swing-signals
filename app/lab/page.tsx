import { q, getAnalytics } from "@/lib/db";
import Backtester from "@/components/Backtester";
import PatternTable from "@/components/PatternTable";
import { latestPatterns } from "@/lib/jobs/common";
import { getCosts } from "@/lib/notify/settings";
import { f2, pct, utc, sname } from "@/lib/format";
import { tierOf } from "@/lib/signals/generate";
import { normCdf } from "@/lib/quant/stats";
export const dynamic = "force-dynamic";

export default async function Lab() {
  const [versions, history, patterns, costs, fam, run] = await Promise.all([
    q<any>(`SELECT * FROM strategy_versions WHERE active ORDER BY (oos_metrics->>'expectancyR')::float DESC NULLS LAST`),
    q<any>(`SELECT id, strategy, timeframe, params, created_at, reason, active FROM strategy_versions ORDER BY id DESC LIMIT 60`),
    latestPatterns(), getCosts(), getAnalytics<any>("indicator_usefulness").catch(() => null),
    q<any>(`SELECT id, finished_at, summary FROM research_runs WHERE kind='research' AND status='ok' ORDER BY id DESC LIMIT 1`),
  ]);
  const r = run[0];
  return (
    <div className="stack">
      <div className="page-h"><h1>Strategy laboratory</h1><p>Last research run {r ? `#${r.id} · ${utc(r.finished_at)} UTC` : "— never"}</p></div>
      <div className="panel">
        <div className="panel-h"><h2>Strategy comparison — walk-forward out-of-sample, after costs</h2><span className="muted">{versions.length} active versions</span></div>
        <div className="panel-b tight scroll">
          {versions.length ? (
            <table className="t">
              <thead><tr><th>Strategy</th><th>TF</th><th className="r">Trades</th><th className="r">Win</th><th className="r">Need</th><th className="r">Exp R</th><th className="r">PF</th><th className="r">Return</th><th className="r">Max DD</th><th className="r">Sharpe</th><th className="r">t</th><th className="r">adj. p</th><th className="r">IS exp R</th><th className="r">Last 30</th><th>Verdict</th></tr></thead>
              <tbody>{versions.map((v: any) => {
                const m = v.oos_metrics, is = v.is_metrics?.metrics;
                const tier = tierOf(m, 2);
                const adjP = Math.min(1, 2 * (1 - normCdf(Math.abs(m.expectancyT ?? 0))) * versions.length);
                return (
                  <tr key={v.id}><td><b>{sname(v.strategy)}</b><div className="muted mono" style={{ fontSize: 10.5 }}>v{v.id} {JSON.stringify(v.params)}</div></td><td>{v.timeframe}</td><td className="r">{m.trades}</td><td className="r">{pct(m.winRate, 0)}</td><td className="r muted">{pct(m.breakevenWinRate, 0)}</td>
                    <td className={`r ${m.expectancyR > 0 ? "up" : "down"}`}>{f2(m.expectancyR)}</td><td className="r">{f2(m.profitFactor)}</td><td className={`r ${m.totalReturnPct > 0 ? "up" : "down"}`}>{f2(m.totalReturnPct, 0)}%</td>
                    <td className="r">{f2(m.maxDrawdownPct, 0)}%</td><td className="r">{f2(m.sharpe)}</td><td className="r">{f2(m.expectancyT)}</td><td className={`r ${adjP < 0.05 ? "up" : "muted"}`}>{adjP < 0.001 ? "<0.001" : f2(adjP, 3)}</td><td className="r muted">{f2(is?.expectancyR)}</td><td className="r">{m.recent ? `${f2(m.recent.expR)}R` : "—"}</td>
                    <td>{tier === "A" ? <span className="chip up">robust edge (tier A)</span> : tier === "B" ? <span className="chip gold">candidate (tier B)</span> : m.expectancyR > 0 ? <span className="chip warn">indistinguishable from luck</span> : <span className="chip down">no edge</span>}</td></tr>
                );
              })}</tbody>
            </table>
          ) : <div className="empty">No strategy has been tested yet — run the research job.</div>}
        </div>
        <div className="panel-b muted" style={{ fontSize: 11.5, borderTop: "1px solid var(--line)" }}>Win/expectancy describe the walk-forward <i>procedure</i> (parameters re-chosen on each training window, then traded blind on the next). "IS exp R" is the flattering full-sample optimum, shown only to expose overfitting. "adj. p" is Bonferroni-adjusted for the number of strategy versions tested — with this many tests, a few strategies will look profitable by pure chance. Return/DD assume 1% risk per trade, compounding.</div>
      </div>

      <div className="panel"><div className="panel-h"><h2>Backtest runner</h2></div><div className="panel-b"><Backtester costs={costs} /></div></div>

      <div className="grid g-main">
        <div className="panel"><div className="panel-h"><h2>Pattern discovery</h2><span className="muted">IS = first 70%, OOS = last 30% · FDR-controlled</span></div><div className="panel-b"><PatternTable rows={patterns.map((r: any) => ({ key: r.key, name: r.name, family: r.family, timeframe: r.timeframe, horizon: r.horizon, direction: r.direction, status: r.status, active_now: r.active_now, stats: { q: r.stats.q, tradeable: r.stats.tradeable, is: { n: r.stats.is.n, excess: r.stats.is.excess }, oos: { n: r.stats.oos.n, meanRet: r.stats.oos.meanRet, hit: r.stats.oos.hit, baseHit: r.stats.oos.baseHit } } }))} /></div></div>
        <div className="stack">
          <div className="panel"><div className="panel-h"><h2>Which indicators carry information?</h2></div>
            <div className="panel-b tight"><table className="t"><thead><tr><th>Family</th><th className="r">Tested</th><th className="r">Validated</th><th className="r">Failed OOS</th></tr></thead>
              <tbody>{(fam?.value ?? []).map((x: any) => <tr key={x.family}><td>{x.family}</td><td className="r">{x.tested}</td><td className={`r ${x.validated ? "up" : ""}`}>{x.validated}</td><td className="r">{x.failed_oos}</td></tr>)}</tbody></table></div>
          </div>
          <div className="panel"><div className="panel-h"><h2>Version history</h2><span className="muted">no silent changes</span></div>
            <div className="panel-b tight scroll" style={{ maxHeight: 360 }}><table className="t"><tbody>{history.map((h: any) => (
              <tr key={h.id}><td className="mono muted">v{h.id}</td><td className="wrap"><b>{sname(h.strategy)}</b> {h.timeframe} {h.active ? <span className="chip up">active</span> : <span className="chip">retired</span>}<div className="muted" style={{ fontSize: 11 }}>{h.reason}</div></td><td className="mono muted">{utc(h.created_at, false)}</td></tr>
            ))}</tbody></table></div>
          </div>
          {r?.summary?.notes?.length > 0 && <details className="panel panel-b"><summary>Research run notes ({r.summary.notes.length})</summary><ul className="facts">{r.summary.notes.map((n: string, i: number) => <li key={i}>{n}</li>)}</ul></details>}
        </div>
      </div>
    </div>
  );
}
