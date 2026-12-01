import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { migrate, logJob, q1 } from "@/lib/db";
import { research } from "@/lib/jobs/research";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
// Prefer the GitHub Actions workflow for research (no time limit). This route is a fallback.
async function run(req: Request) {
  await migrate();
  if (!(await cronAuthorized(req))) {
    // keyless calls allowed at most once every 20 hours
    const last = await q1<{ h: number }>(`SELECT extract(epoch from now()-max(started_at))/3600 AS h FROM job_log WHERE job='research'`);
    if (last?.h != null && Number(last.h) < 20) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  }
  try { const s = await logJob("research", () => research(() => {})); return NextResponse.json({ ok: true, patterns: s.patterns, changes: s.versionChanges }); }
  catch (e: any) { return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 }); }
}
export const GET = run;
export const POST = run;
