// Session-protected. Finds the chat of whoever last messaged the user's bot, stores it, sends a confirmation.
import { NextResponse } from "next/server";
import { secret, setSecret } from "@/lib/secrets";
import { sendTelegram } from "@/lib/notify/channels";

export async function POST() {
  const token = await secret("telegram_token", "TELEGRAM_BOT_TOKEN");
  if (!token) return NextResponse.json({ ok: false, message: "Save your bot token in Settings → API keys first." }, { status: 400 });
  const j: any = await fetch(`https://api.telegram.org/bot${token}/getUpdates`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
  const chat = [...(j?.result ?? [])].reverse().map((u: any) => u.message?.chat?.id).find((id: unknown) => id != null);
  if (!chat) return NextResponse.json({ ok: false, message: "No message found — open your bot in Telegram, press Start (or send any message), then try again." }, { status: 400 });
  await setSecret("telegram_chat", String(chat));
  const t = await sendTelegram({ title: "Aurum connected ✅", body: "You'll get signals, exits and key alerts here." });
  return NextResponse.json({ ok: t.ok, message: t.ok ? "Connected — check Telegram." : t.error });
}
