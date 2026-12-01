import { OZ_PER_LOT } from "../config";

export interface RiskSettings { capital: number; riskPct: number; maxRiskPct: number; minLot: number; lotStep: number }
export const DEFAULT_RISK: RiskSettings = { capital: 10000, riskPct: 1, maxRiskPct: 2, minLot: 0.01, lotStep: 0.01 };

/** Position size so that a stop-out loses ~riskPct of capital (incl. estimated round-trip costs). */
export function positionSize(entry: number, stop: number, rs: RiskSettings, costPerOz = 0.5) {
  const riskPct = Math.min(rs.riskPct, rs.maxRiskPct);
  const riskUsd = (rs.capital * riskPct) / 100;
  const perOz = Math.abs(entry - stop) + costPerOz;
  const ozRaw = perOz > 0 ? riskUsd / perOz : 0;
  const lots = Math.floor(ozRaw / OZ_PER_LOT / rs.lotStep) * rs.lotStep;
  const oz = lots * OZ_PER_LOT;
  const warnings: string[] = [];
  if (lots < rs.minLot) warnings.push(`Stop is too wide for this account: even ${rs.minLot} lot would risk $${(rs.minLot * OZ_PER_LOT * perOz).toFixed(0)} (> ${riskPct}% of capital). Skip or reduce.`);
  const notional = oz * entry;
  if (notional > rs.capital * 20) warnings.push(`Implied leverage ${(notional / rs.capital).toFixed(0)}× — above typical retail limits for gold (20:1 in the EU).`);
  return {
    riskPct, riskUsd, lots: Math.max(0, +lots.toFixed(2)), oz, notional,
    actualRiskUsd: oz * perOz, leverage: notional / rs.capital, warnings,
  };
}
