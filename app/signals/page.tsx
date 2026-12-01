import { q } from "@/lib/db";
import PositionCalc from "@/components/PositionCalc";
import { getRiskSettings, getCosts } from "@/lib/notify/settings";
import { f2, pct, utc, ago, sname } from "@/lib/format";
export const dynamic = "force-dynamic";

export default async function Signals() {
  const [active, hist, risk, costs] = await Promise.all([
    q<any>(`SELECT * FROM signals WHERE status IN ('pending','open') ORDER BY CASE tier WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END, created_at DESC`),
    q<any>(`SELECT * FROM signals WHERE status NOT IN ('pending','open') ORDER BY created_at DESC LIMIT 200`),
    getRiskSettings(), getCosts(),
  ]);
  const cost = costs.spread + 2 * costs.slippage;
  const supported = active.filter((s: any) => s.tier !== "C"), info = active.filter((s: any) => s.tier === "C");
  return (
    <div className="stack">
      <div className="page-h"><h1>Trading signals</h1><p>Win rates are walk-forward out-of-sample results, net of costs. Model confidence is a separate subjective score.</p></div>
      {!supported.length && <div className="note">No statistically supported signal is active. <b>HOLD / NO TRADE.</b> {info.length ? `${info.length} unsupported (tier C) trigger(s) shown below for information only.` : ""}</div>}
      {[...supported, ...info].map((s: any) => s.tier === "C" ? (
        <details key={s.id} id={`s${s.id}`} className="panel">
          <summary className="panel-h" style={{ display: "flex" }}><span className="row"><span className="tier C">C</span><span className={s.side === "long" ? "up" : "down"}>{s.side === "long" ? "BUY" : "SHORT"} #{s.id}</span>{sname(s.strategy)} <span className="chip">{s.timeframe}</span><span className="muted">unsupported trigger, informational only · OOS {f2(s.stats.expectancyR)}R/trade, n={s.stats.n}</span></span></summary>
          <SignalBody s={s} risk={risk} cost={cost} />
        </details>
      ) : (
        <div key={s.id} id={`s${s.id}`} className="panel">
          <div className="panel-h">
            <div className="row"><span className={`tier ${s.tier}`}>{s.tier}</span><b className={s.side === "long" ? "up" : "down"} style={{ fontSize: 15 }}>{s.side === "long" ? "BUY" : "SHORT"} #{s.id}</b><b>{sname(s.strategy)}</b><span className="chip">{s.timeframe}</span><span className="chip">{s.horizon}</span><span className="chip">{s.status}</span></div>
            <span className="muted mono">#{s.id} · {utc(s.bar_ts)} UTC · {ago(s.created_at)}</span>
          </div>
          <SignalBody s={s} risk={risk} cost={cost} />
        </div>
      ))}
      <div className="panel">
        <div className="panel-h"><h2>Signal history</h2><span className="muted">{hist.length} closed</span></div>
        <div className="panel-b tight scroll">
          {hist.length ? (
            <table className="t">
              <thead><tr><th>#</th><th>Time (UTC)</th><th>Tier</th><th>Side</th><th>Strategy</th><th>TF</th><th className="r">Entry</th><th className="r">Stop</th><th className="r">Target</th><th className="r">Exit</th><th>Status</th><th className="r">R</th></tr></thead>
              <tbody>{hist.map((s: any) => (
                <tr key={s.id}><td className="muted">{s.id}</td><td className="mono">{utc(s.bar_ts)}</td><td><span className={`tier ${s.tier}`}>{s.tier}</span></td><td className={s.side === "long" ? "up" : "down"}>{s.side}</td><td>{sname(s.strategy)}</td><td>{s.timeframe}</td>
                  <td className="r">{f2(s.fill_price ?? s.price)}</td><td className="r">{f2(s.stop)}</td><td className="r">{f2(s.target)}</td><td className="r">{f2(s.exit_price)}</td>
                  <td>{s.status}</td><td className={`r ${s.r_multiple > 0 ? "up" : s.r_multiple < 0 ? "down" : ""}`}>{s.r_multiple != null ? f2(s.r_multiple) : "—"}</td></tr>
              ))}</tbody>
            </table>
          ) : <div className="empty">No closed signals yet. Every signal is recorded and scored automatically.</div>}
        </div>
      </div>
    </div>
  );
}

function SignalBody({ s, risk, cost }: { s: any; risk: any; cost: number }) {
  return (
    <>
          <div className="panel-b grid g3">
            <div className="stack">
              <dl className="kv">
                <dt>Price at signal</dt><dd>{f2(s.price)}</dd>
                <dt>Entry zone</dt><dd>{f2(s.entry_low)} – {f2(s.entry_high)}</dd>
                <dt>Stop-loss</dt><dd className="down">{f2(s.stop)}</dd>
                <dt>Take-profit</dt><dd className="up">{f2(s.target)}</dd>
                <dt>Risk : reward</dt><dd>1 : {f2(s.rr, 1)}</dd>
                <dt>Valid until</dt><dd>{utc(s.valid_until)}</dd>
                <dt>Time stop</dt><dd>{utc(s.max_hold_until)}</dd>
                {s.fill_price && <><dt>Filled</dt><dd>{f2(s.fill_price)} · {utc(s.filled_at)}</dd></>}
              </dl>
            </div>
            <div className="stack">
              <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".07em" }}>Statistical (out-of-sample)</div>
              <dl className="kv">
                <dt>Historical win rate</dt><dd>{pct(s.stats.winRate)} <span className="muted">[{pct(s.stats.winLo, 0)}–{pct(s.stats.winHi, 0)}]</span></dd>
                <dt>Break-even win rate</dt><dd>{pct(s.stats.breakeven)}</dd>
                <dt>Observations</dt><dd>{s.stats.n} trades</dd>
                <dt>Expectancy</dt><dd className={s.stats.expectancyR > 0 ? "up" : "down"}>{f2(s.stats.expectancyR)}R</dd>
                <dt>Profit factor</dt><dd>{f2(s.stats.profitFactor)}</dd>
                <dt>In this regime ({s.regime})</dt><dd>{s.stats.regimeN != null ? `${f2(s.stats.regimeExpR)}R · n=${s.stats.regimeN}` : "—"}</dd>
              </dl>
              <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".07em", marginTop: 6 }}>Model confidence (subjective): {s.model_confidence}/100</div>
              <div className="bar"><i style={{ width: `${s.model_confidence}%` }} /></div>
              <details><summary>How it is scored</summary><ul className="facts">{s.explanation.confidenceParts.map((p: any) => <li key={p.name}>{p.name}: {p.points}/{p.max}</li>)}</ul></details>
            </div>
            <div className="stack">
              <div className="muted" style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: ".07em" }}>Position size</div>
              <PositionCalc entry={(s.entry_low + s.entry_high) / 2} stop={s.stop} risk={risk} cost={cost} />
            </div>
          </div>
          <div className="panel-b grid g2" style={{ borderTop: "1px solid var(--line)" }}>
            <div><b>Why</b><ul className="facts">{s.explanation.why.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
              <b>Evidence</b><ul className="facts">{s.explanation.evidence.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
              {!!s.explanation.confluence.length && <><b>Confluence</b><ul className="facts">{s.explanation.confluence.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>}</div>
            <div><b>Invalidated if</b><ul className="facts">{s.explanation.invalidation.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul>
              {!!s.explanation.risks.length && <><b className="warn">Risks</b><ul className="facts">{s.explanation.risks.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></>}</div>
          </div>
    </>
  );
}
