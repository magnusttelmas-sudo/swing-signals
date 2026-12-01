import { q, q1 } from "../db";
import { loadBars, loadMacro } from "../data/store";
import { Features, type MacroInput } from "../quant/features";
import { MACRO_SERIES } from "../data/fred";
import { TF_MINUTES, type TF } from "../config";
import { createHash } from "node:crypto";

export async function macroInput(): Promise<MacroInput> {
  const out: MacroInput = {};
  for (const s of MACRO_SERIES) {
    const pts = await loadMacro(s.id);
    if (pts.length) out[s.id] = { points: pts, lagDays: s.lagDays };
  }
  const dxy = await loadMacro("DXY");
  if (dxy.length) out.DXY = { points: dxy, lagDays: 1 };
  return out;
}

/** Features over CLOSED bars only (an in-progress bar is dropped). */
export async function closedFeatures(tf: TF, limit?: number, macro?: MacroInput): Promise<Features | null> {
  const bars = await loadBars(tf, { limit });
  const now = Date.now();
  const closed = bars.filter((b) => b.t + TF_MINUTES[tf] * 60_000 <= now);
  if (closed.length < 250) return null;
  return new Features(closed, tf, macro);
}

export async function latestRunId(kind = "research"): Promise<number | null> {
  const r = await q1<{ id: number }>(`SELECT id FROM research_runs WHERE kind=$1 AND status='ok' ORDER BY id DESC LIMIT 1`, [kind]);
  return r?.id ?? null;
}

export async function latestPatterns() {
  const id = await latestRunId();
  if (!id) return [];
  return q<any>(`SELECT key,name,family,timeframe,horizon,direction,status,active_now,stats FROM patterns WHERE run_id=$1`, [id]);
}

export async function activeVersions() {
  return q<any>(`SELECT id,strategy,timeframe,params,oos_metrics,created_at,reason FROM strategy_versions WHERE active ORDER BY strategy,timeframe`);
}

export const hashParams = (p: unknown) => createHash("sha1").update(JSON.stringify(p, Object.keys(p as object).sort())).digest("hex").slice(0, 12);
