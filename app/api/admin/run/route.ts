// Session-protected (via proxy.ts) manual job runner used by Settings → Data setup.
import { NextResponse } from "next/server";
import { migrate, logJob } from "@/lib/db";
import { backfillPart, BACKFILL_PARTS, type BackfillPart } from "@/lib/jobs/backfill";
import { research } from "@/lib/jobs/research";
import { tick } from "@/lib/jobs/tick";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request) {
  const { job, part } = await req.json().catch(() => ({}));
  await migrate();
  try {
    if (job === "backfill" && BACKFILL_PARTS.includes(part)) return NextResponse.json({ ok: true, message: await logJob(`backfill:${part}`, () => backfillPart(part as BackfillPart)) });
    if (job === "research") {
      const s = await logJob("research", () => research(() => {}));
      const v = Object.entries(s.patterns ?? {}).map(([tf, x]: any) => `${tf} ${x.validated}/${x.tested} validated`).join(", ");
      return NextResponse.json({ ok: true, message: `research done — patterns: ${v || "none"}; strategy versions changed: ${s.versionChanges?.length ?? 0}` });
    }
    if (job === "tick") { const r = await logJob("tick", () => tick()); return NextResponse.json({ ok: true, message: `tick: ${JSON.stringify(r)}` }); }
    return NextResponse.json({ ok: false, message: "unknown job" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ ok: false, message: String(e?.message ?? e) }, { status: 500 });
  }
}
