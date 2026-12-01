import { q, q1 } from "../db";
import { DEFAULT_COSTS } from "../config";
import { DEFAULT_RISK, type RiskSettings } from "../signals/risk";

export type AlertKind = "signal" | "level" | "breakout" | "invalidation" | "volatility" | "event" | "outcome" | "system";
export interface AlertSettings {
  push: boolean; email: boolean; telegram: boolean;
  kinds: Record<AlertKind, boolean>;
  horizons: { intraday: boolean; short: boolean; swing: boolean };
  minTier: "A" | "B" | "C";
  maxPerDay: number;
  levelCooldownHours: number;
  volSpikeMultiple: number;
  eventLeadHours: number;
  quietHoursUtc: [number, number] | null;
}
export const DEFAULT_ALERTS: AlertSettings = {
  push: true, email: false, telegram: true,
  kinds: { signal: true, level: true, breakout: true, invalidation: true, volatility: true, event: true, outcome: true, system: true },
  horizons: { intraday: false, short: true, swing: true },
  minTier: "B", maxPerDay: 12, levelCooldownHours: 12, volSpikeMultiple: 3, eventLeadHours: 2, quietHoursUtc: null,
};

export async function getSetting<T>(key: string, def: T): Promise<T> {
  const r = await q1<{ value: T }>(`SELECT value FROM settings WHERE key=$1`, [key]);
  if (!r) return def;
  return typeof def === "object" && def && !Array.isArray(def) ? { ...def, ...(r.value as any) } : r.value;
}
export async function setSetting(key: string, value: unknown) {
  await q(`INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`, [key, JSON.stringify(value)]);
}
export const getAlertSettings = () => getSetting<AlertSettings>("alerts", DEFAULT_ALERTS);
export const getRiskSettings = () => getSetting<RiskSettings>("risk", DEFAULT_RISK);
export const getCosts = () => getSetting("costs", DEFAULT_COSTS);
