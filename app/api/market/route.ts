import { NextResponse, after } from "next/server";
import { snapshot } from "@/lib/queries";
import { q1, logJob } from "@/lib/db";
import { tick } from "@/lib/jobs/tick";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET() {
  // While the app is open (the ticker polls every 30 s), keep data fresh even without an external scheduler.
  const last = await q1<{ m: number }>(`SELECT extract(epoch from now()-max(started_at))/60 AS m FROM job_log WHERE job='tick'`).catch(() => null);
  if (last?.m == null || Number(last.m) >= 5) after(() => logJob("tick", () => tick()).catch(() => {}));
  return NextResponse.json(await snapshot());
}
