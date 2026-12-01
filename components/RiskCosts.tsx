"use client";
import { useState } from "react";
export default function RiskCosts({ risk, costs }: { risk: any; costs: any }) {
  const [r, setR] = useState(risk), [c, setC] = useState(costs), [msg, setMsg] = useState<string | null>(null);
  async function save() { const res = await fetch("/api/settings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ risk: r, costs: c }) }); setMsg(res.ok ? "Saved" : "Failed"); setTimeout(() => setMsg(null), 1500); }
  const num = (o: any, set: any, k: string, label: string, step = "1") => <div className="field" style={{ width: 150 }}><label>{label}</label><input className="input num" type="number" step={step} value={o[k]} onChange={(e) => set({ ...o, [k]: +e.target.value })} /></div>;
  return (
    <div className="stack">
      <b>Risk</b>
      <div className="row">{num(r, setR, "capital", "Capital (USD)", "100")}{num(r, setR, "riskPct", "Risk per trade %", "0.25")}{num(r, setR, "maxRiskPct", "Max risk per trade %", "0.25")}{num(r, setR, "minLot", "Min lot", "0.01")}</div>
      <b>Trading costs (USD per oz)</b>
      <div className="row">{num(c, setC, "spread", "Spread (round trip)", "0.05")}{num(c, setC, "slippage", "Slippage per side", "0.05")}{num(c, setC, "commissionPerLot", "Commission $/lot/side", "0.5")}</div>
      <div className="row"><button className="btn primary" onClick={save}>Save</button>{msg && <span className="chip gold">{msg}</span>}<span className="muted">Costs apply to the next research run and to Strategy Lab backtests.</span></div>
    </div>
  );
}
