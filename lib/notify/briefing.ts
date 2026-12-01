// Plain-text "what should I do now" briefing built from the latest assessment and active signals.
import { latestAssessment, snapshot, activeSignals } from "../queries";

const f = (x: unknown, d = 2) => (typeof x === "number" && Number.isFinite(x) ? x.toFixed(d) : "—");

export async function buildBriefing() {
  const [as, snap, sigs] = await Promise.all([latestAssessment(), snapshot(), activeSignals()]);
  const a = as?.payload;
  if (!a) return { title: "Aurum briefing", body: "No assessment yet — run research first." };
  const acts = (a.verdicts ?? []).filter((v: any) => v.action !== "NO TRADE");
  const lines: string[] = [];
  lines.push(`XAU/USD ${f(snap?.price ?? a.price)} (${snap?.changePct != null ? `${snap.changePct >= 0 ? "+" : ""}${f(snap.changePct)}%` : "—"})`);
  lines.push("");
  if (!acts.length) lines.push("➡️ WAIT — no statistically supported setup on any horizon.");
  for (const v of acts) {
    const s = sigs.find((x: any) => v.signalIds?.includes(x.id));
    lines.push(`➡️ ${v.action === "SELL" ? "SHORT" : v.action} ${(v.signalIds ?? []).map((i: number) => `#${i}`).join(" ")} (${v.label})${s ? ` · tier ${s.tier}` : ""}`);
    if (s) lines.push(`   Entry ${f(s.entry_low)}–${f(s.entry_high)} | SL ${f(s.stop)} | TP ${f(s.target)} | R:R 1:${f(s.rr, 1)}`);
  }
  lines.push(...(a.verdicts ?? []).filter((v: any) => v.action === "NO TRADE").map((v: any) => `   ${v.label}: no trade`));
  lines.push("");
  lines.push(`Lean: ${a.bias} (${a.score > 0 ? "+" : ""}${a.score}, not a probability) · trend D ${a.trend?.daily} / 4H ${a.trend?.h4} / 1H ${a.trend?.h1}`);
  const R1 = a.levels?.daily?.resistances?.[0], S1 = a.levels?.daily?.supports?.[0];
  if (R1 || S1) lines.push(`Levels: R ${f(R1?.price)} · S ${f(S1?.price)}`);
  for (const sc of (a.scenarios ?? []).slice(0, 2)) lines.push(`${sc.name === "Bullish" ? "▲" : "▼"} ${sc.trigger} → ${sc.targets}`);
  const c = a.catalysts?.[0];
  if (c) lines.push(`Next: ${c.title} · ${new Date(c.ts).toUTCString().slice(0, 22)} UTC`);
  for (const w of (a.warnings ?? []).slice(0, 2)) lines.push(`⚠️ ${w}`);
  return { title: `Aurum briefing · ${acts.length ? acts.map((v: any) => (v.action === "SELL" ? "SHORT" : v.action)).join("/") : "WAIT"}`, body: lines.join("\n"), url: "/" };
}
