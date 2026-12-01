"use client";
import { useEffect, useRef, useState } from "react";
import { createChart, LineSeries, type UTCTimestamp } from "lightweight-charts";
import { STRATEGIES } from "@/lib/backtest/strategies";

const f = (x: any, d = 2) => (typeof x === "number" && Number.isFinite(x) ? x.toFixed(d) : x === Infinity ? "∞" : "—");
const p = (x: any, d = 1) => (typeof x === "number" && Number.isFinite(x) ? (x * 100).toFixed(d) + "%" : "—");

export default function Backtester({ costs }: { costs: { spread: number; slippage: number; commissionPerLot: number } }) {
  const [sid, setSid] = useState(STRATEGIES[0].id);
  const s = STRATEGIES.find((x) => x.id === sid)!;
  const [tf, setTf] = useState<string>(s.tfs.includes("1day") ? "1day" : s.tfs[0]);
  const [mode, setMode] = useState<"walkforward" | "single">("walkforward");
  const [params, setParams] = useState<Record<string, number>>(s.defaults);
  const [c, setC] = useState(costs);
  const [risk, setRisk] = useState(1);
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [res, setRes] = useState<any>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const eq = useRef<HTMLDivElement>(null);

  useEffect(() => { setParams(s.defaults); if (!s.tfs.includes(tf as any)) setTf(s.tfs[0]); }, [sid]); // eslint-disable-line

  async function run() {
    setBusy(true); setErr(null);
    try {
      const r = await fetch("/api/backtest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ strategy: sid, timeframe: tf, mode, params, costs: c, riskPct: risk, from: from || undefined, to: to || undefined }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error ?? r.statusText);
      setRes(j);
    } catch (e: any) { setErr(e.message); setRes(null); } finally { setBusy(false); }
  }
  useEffect(() => {
    if (!eq.current || !res?.equity?.length) return;
    const ch = createChart(eq.current, { autoSize: true, layout: { background: { color: "transparent" }, textColor: "#86868b", attributionLogo: true }, grid: { vertLines: { color: "#f1f1f4" }, horzLines: { color: "#f1f1f4" } }, rightPriceScale: { borderColor: "#e8e8ed" }, timeScale: { borderColor: "#e8e8ed" } });
    const l = ch.addSeries(LineSeries, { color: "#b07d2b", lineWidth: 2, priceLineVisible: false });
    const seen = new Set<number>();
    l.setData(res.equity.map((e: any) => ({ time: Math.floor(e.t / 1000) as UTCTimestamp, value: e.v })).filter((d: any) => !seen.has(d.time) && seen.add(d.time)));
    ch.timeScale().fitContent();
    return () => ch.remove();
  }, [res]);

  const m = res?.metrics;
  return (
    <div className="stack">
      <div className="grid g4">
        <div className="field"><label>Strategy</label><select className="input" value={sid} onChange={(e) => setSid(e.target.value)}>{STRATEGIES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div className="field"><label>Timeframe</label><select className="input" value={tf} onChange={(e) => setTf(e.target.value)}>{s.tfs.map((t) => <option key={t}>{t}</option>)}</select></div>
        <div className="field"><label>Mode</label><select className="input" value={mode} onChange={(e) => setMode(e.target.value as any)}><option value="walkforward">Walk-forward (out-of-sample)</option><option value="single">Single run (in-sample)</option></select></div>
        <div className="field"><label>Risk per trade %</label><input className="input num" type="number" step="0.25" value={risk} onChange={(e) => setRisk(+e.target.value)} /></div>
      </div>
      <div className="muted">{s.description}</div>
      {mode === "single" && (
        <div className="row">
          {Object.keys(s.grid).map((k) => <div key={k} className="field" style={{ width: 110 }}><label>{k}</label><input className="input num" type="number" step="0.05" value={params[k] ?? ""} onChange={(e) => setParams({ ...params, [k]: +e.target.value })} /></div>)}
          <div className="field" style={{ width: 140 }}><label>From</label><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div className="field" style={{ width: 140 }}><label>To</label><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
      )}
      <div className="row">
        <div className="field" style={{ width: 110 }}><label>Spread $</label><input className="input num" type="number" step="0.05" value={c.spread} onChange={(e) => setC({ ...c, spread: +e.target.value })} /></div>
        <div className="field" style={{ width: 110 }}><label>Slippage $/side</label><input className="input num" type="number" step="0.05" value={c.slippage} onChange={(e) => setC({ ...c, slippage: +e.target.value })} /></div>
        <div className="field" style={{ width: 130 }}><label>Commission $/lot/side</label><input className="input num" type="number" step="0.5" value={c.commissionPerLot} onChange={(e) => setC({ ...c, commissionPerLot: +e.target.value })} /></div>
        <button className="btn primary" onClick={run} disabled={busy} style={{ alignSelf: "flex-end" }}>{busy ? "Running…" : "Run backtest"}</button>
      </div>
      {err && <div className="note bad">{err}</div>}
      {res?.warning && <div className="note warn">{res.warning}</div>}
      {res && !m && <div className="note">No trades in this configuration.</div>}
      {m && (
        <>
          <div className="grid g4">
            {[["Trades", m.trades, ""], ["Win rate", p(m.winRate), `need ${p(m.breakevenWinRate)}`], ["Expectancy", `${f(m.expectancyR)}R`, `gross ${f(res.gross?.expectancyR)}R`], ["Profit factor", f(m.profitFactor), ""],
              ["Total return", `${f(m.totalReturnPct, 1)}%`, `CAGR ${f(m.cagrPct, 1)}%`], ["Max drawdown", `${f(m.maxDrawdownPct, 1)}%`, ""], ["Sharpe", f(m.sharpe), "daily, annualised"], ["Avg win / loss", `${f(m.avgWinR)}R / ${f(m.avgLossR)}R`, `t = ${f(m.expectancyT)}`]].map(([l, v, sub]) => (
              <div key={l as string} className="panel panel-b stat"><span className="l">{l}</span><span className="v">{v}</span><span className="muted" style={{ fontSize: 11 }}>{sub}</span></div>
            ))}
          </div>
          {res.mode === "walkforward" && res.isBest && (
            <div className="note">Overfitting check: the best <i>in-sample</i> parameter set shows {f(res.isBest.metrics.expectancyR)}R/trade; the honest walk-forward result is {f(m.expectancyR)}R/trade. {m.expectancyR < 0.5 * res.isBest.metrics.expectancyR ? "Large gap → in-sample results are flattering." : "Gap is modest."}</div>
          )}
          <div className="panel"><div className="panel-h"><h3>Equity (start = 100, {risk}% risk per trade, compounding)</h3><span className="muted">{res.ms} ms · {res.bars} bars</span></div><div className="panel-b"><div ref={eq} style={{ height: 240 }} /></div></div>
          <div className="grid g3">
            {([["By market regime (at entry)", res.regimes], ["By side", res.bySide], ["By year", res.byYear]] as const).map(([t, rows]) => (
              <div key={t} className="panel"><div className="panel-h"><h3>{t}</h3></div><div className="panel-b tight scroll" style={{ maxHeight: 260 }}>
                <table className="t"><thead><tr><th>Group</th><th className="r">n</th><th className="r">Win</th><th className="r">Exp R</th><th className="r">PF</th></tr></thead>
                  <tbody>{(rows ?? []).map((r: any) => <tr key={r.key}><td>{r.key}</td><td className="r">{r.trades}</td><td className="r">{p(r.winRate, 0)}</td><td className={`r ${r.expectancyR > 0 ? "up" : "down"}`}>{f(r.expectancyR)}</td><td className="r">{f(r.profitFactor)}</td></tr>)}</tbody></table>
              </div></div>
            ))}
          </div>
          {res.folds && (
            <details className="panel panel-b"><summary>Walk-forward folds ({res.folds.length})</summary>
              <table className="t"><thead><tr><th>Train</th><th>Test</th><th>Chosen params</th><th className="r">OOS trades</th><th className="r">OOS exp R</th></tr></thead>
                <tbody>{res.folds.map((fo: any, i: number) => <tr key={i}><td className="mono">{new Date(fo.trainFrom).toISOString().slice(0, 10)} → {new Date(fo.trainTo).toISOString().slice(0, 10)}</td><td className="mono">{new Date(fo.testFrom).toISOString().slice(0, 10)} → {new Date(fo.testTo).toISOString().slice(0, 10)}</td><td className="mono">{fo.params ? JSON.stringify(fo.params) : "none qualified → flat"}</td><td className="r">{fo.oosTrades}</td><td className="r">{f(fo.oosExpR)}</td></tr>)}</tbody></table>
            </details>
          )}
        </>
      )}
    </div>
  );
}
