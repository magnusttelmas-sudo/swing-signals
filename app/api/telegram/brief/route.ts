// Session-protected. Sends the current briefing to Telegram.
import { NextResponse } from "next/server";
import { buildBriefing } from "@/lib/notify/briefing";
import { sendTelegram } from "@/lib/notify/channels";
export const dynamic = "force-dynamic";
export async function POST() {
  const r = await sendTelegram(await buildBriefing());
  return NextResponse.json({ ok: r.ok, message: r.ok ? "Briefing sent to Telegram." : r.error }, { status: r.ok ? 200 : 400 });
}
