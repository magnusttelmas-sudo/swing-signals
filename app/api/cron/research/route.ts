import { NextResponse } from "next/server";
import { cronAuthorized } from "@/lib/auth";
import { migrate, logJob } from "@/lib/db";
import { research } from "@/lib/jobs/research";
export const dynamic = "force-dynamic";
export const maxDuration = 300;
// Prefer the GitHub Actions workflow for research (no time limit). This route is a fallback.
async function run(req: Request) {
  if (!cronAuthorized(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  await migrate();
  try { const s = await logJob("research", () => research(() => {})); return NextResponse.json({ ok: true, patterns: s.patterns, changes: s.versionChanges }); }
  catch (e: any) { return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 }); }
}
export const GET = run;
export const POST = run;
