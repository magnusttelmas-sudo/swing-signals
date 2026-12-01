"use client";
import { useState } from "react";
import { positionSize, type RiskSettings } from "@/lib/signals/risk";

export default function PositionCalc({ entry, stop, risk, cost }: { entry: number; stop: number; risk: RiskSettings; cost: number }) {
  const [cap, setCap] = useState(risk.capital);
  const [rp, setRp] = useState(risk.riskPct);
  const r = positionSize(entry, stop, { ...risk, capital: cap, riskPct: rp }, cost);
  return (
    <div className="stack">
      <div className="row">
        <div className="field" style={{ width: 120 }}><label>Capital $</label><input className="input num" type="number" value={cap} onChange={(e) => setCap(+e.target.value)} /></div>
        <div className="field" style={{ width: 90 }}><label>Risk %</label><input className="input num" type="number" step="0.25" value={rp} onChange={(e) => setRp(+e.target.value)} /></div>
      </div>
      <dl className="kv">
        <dt>Size</dt><dd>{r.lots.toFixed(2)} lots · {r.oz.toFixed(0)} oz</dd>
        <dt>Risk if stopped</dt><dd>${r.actualRiskUsd.toFixed(0)} ({((r.actualRiskUsd / cap) * 100).toFixed(2)}%)</dd>
        <dt>Notional / leverage</dt><dd>${r.notional.toFixed(0)} · {r.leverage.toFixed(1)}×</dd>
      </dl>
      {rp > risk.maxRiskPct && <div className="note warn">Capped at your max risk per trade ({risk.maxRiskPct}%).</div>}
      {r.warnings.map((w, i) => <div key={i} className="note warn">{w}</div>)}
    </div>
  );
}
