import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { migrate, logJob } from "@/lib/db";
import { tick } from "@/lib/jobs/tick";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
async function run(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  await migrate();
  try { return NextResponse.json(await logJob("tick", () => tick())); }
  catch (e: any) { return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 }); }
}
export const GET = run;
export const POST = run;
