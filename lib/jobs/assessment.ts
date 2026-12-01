import { q, q1, getAnalytics } from "../db";
import { loadEvents, loadBars, dataStatus } from "../data/store";
import { closedFeatures, latestPatterns, macroInput } from "./common";
import { assess } from "../analyst/assess";
import { narrate } from "../analyst/llm";

/** Recompute the assessment; persist it when it is meaningfully different or stale. */
export async function refreshAssessment(opts: { reason: string; force?: boolean }) {
  const macro = await macroInput();
  const d1 = await closedFeatures("1day", undefined, macro);
  if (!d1) return null;
  const h4 = await closedFeatures("4h", 3000);
  const h1 = await closedFeatures("1h", 3000);
  const patterns = await latestPatterns();
  const macroA = (await getAnalytics<any>("macro"))?.value;
  const evA = (await getAnalytics<any>("events"))?.value;
  const analogs = (await getAnalytics<any>("analogs"))?.value ?? null;
  const now = Date.now();
  const events = await loadEvents({ from: now - 864e5, to: now + 30 * 864e5 });
  const signals = await q<any>(`SELECT id,strategy,timeframe,horizon,side,tier,price,entry_low,entry_high,stop,target,rr,status,stats,model_confidence FROM signals WHERE status IN ('pending','open')`);
  const st = await dataStatus();
  const dataWarnings = st.filter((s) => s.stale && s.count > 0 && ["1min", "1h", "1day"].includes(s.tf)).map((s) => `Data for ${s.tf} is stale (last bar ${s.last ? new Date(s.last).toISOString().slice(0, 16).replace("T", " ") : "never"} UTC).`);
  if (!st.find((s) => s.tf === "1min")?.count) dataWarnings.push("No live intraday feed yet — price shown is the last daily/hourly close.");
  const live = (await loadBars("1min", { limit: 1 }))[0]?.c ?? null;
  const a = assess({ d1, h4, h1, patterns, macroRels: macroA?.relationships ?? [], macroSnap: macroA?.snapshot ?? [], events, eventStats: evA?.stats ?? [], signals, analogs, dataWarnings, livePrice: live });

  const prev = await q1<any>(`SELECT id, created_at, bias, payload, narrative, narrative_source FROM assessments ORDER BY id DESC LIMIT 1`);
  const ageH = prev ? (now - new Date(prev.created_at).getTime()) / 36e5 : Infinity;
  const verdictKey = (x: any) => x?.verdicts?.map((v: any) => v.action).join("|");
  const moved = prev ? Math.abs(a.price - prev.payload.price) > (a.volatility.atrDaily || Infinity) : true;
  const changed = !prev || prev.bias !== a.bias || verdictKey(prev.payload) !== verdictKey(a) || moved;
  if (!opts.force && !changed && ageH < 6) return { stored: false, assessment: a };
  // rules-based text always reflects the latest facts; an LLM note is only refreshed on meaningful change
  let narrative: string = a.summary.join(" "), source = "rules";
  if (prev?.narrative_source === "llm" && !changed && ageH < 12) { narrative = prev.narrative; source = "llm"; }
  else if (opts.force || changed || ageH >= 12) {
    const n = await narrate(a).catch(() => null);
    narrative = n ?? a.summary.join(" ");
    source = n ? "llm" : "rules";
  }
  await q(`INSERT INTO assessments(bias,payload,narrative,narrative_source) VALUES($1,$2,$3,$4)`, [a.bias, JSON.stringify({ ...a, reason: opts.reason, changed }), narrative, source]);
  return { stored: true, assessment: a };
}
