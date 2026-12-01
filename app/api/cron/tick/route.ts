import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { migrate, logJob, q1 } from "@/lib/db";
import { tick } from "@/lib/jobs/tick";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Callable without a key (e.g. from a GitHub Actions schedule) at most once every 4 minutes,
// so it can't be used to burn API credits. With the cron key it always runs.
async function run(req: Request) {
  await migrate();
  if (!(await cronAuthorized(req))) {
    const last = await q1<{ m: number }>(`SELECT extract(epoch from now()-max(started_at))/60 AS m FROM job_log WHERE job='tick'`);
    if (last?.m != null && Number(last.m) < 4) return NextResponse.json({ skipped: "ran less than 4 minutes ago" });
  }
  try { return NextResponse.json(await logJob("tick", () => tick())); }
  catch (e: any) { return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 }); }
}
export const GET = run;
export const POST = run;
