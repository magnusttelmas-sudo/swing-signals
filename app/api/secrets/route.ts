// Session-protected (proxy.ts). Stores API keys in the app database; values are never sent back.
// Market-data keys are checked with the provider first, so a mistyped key is rejected, not saved.
import { NextResponse } from "next/server";
import { setSecret } from "@/lib/secrets";
const ALLOWED = ["twelvedata", "fred", "anthropic", "resend", "email_to", "telegram_token"] as const;

async function check(k: string, v: string): Promise<string | null> {
  if (k === "twelvedata") {
    const j: any = await fetch(`https://api.twelvedata.com/api_usage?apikey=${encodeURIComponent(v)}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    return j && j.status !== "error" ? null : `Twelve Data rejected this key${j?.message ? `: ${String(j.message).slice(0, 80)}` : ""}`;
  }
  if (k === "fred") {
    const r = await fetch(`https://api.stlouisfed.org/fred/series?series_id=DGS10&file_type=json&api_key=${encodeURIComponent(v)}`, { cache: "no-store" }).catch(() => null);
    return r?.ok ? null : "FRED rejected this key";
  }
  if (k === "telegram_token") {
    const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(v)}/getMe`, { cache: "no-store" }).catch(() => null);
    return r?.ok ? null : "Telegram rejected this bot token";
  }
  return null;
}

export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  const saved: string[] = [], errors: string[] = [];
  for (const k of ALLOWED) {
    if (typeof b[k] !== "string") continue;
    const v = b[k].trim();
    const err = v ? await check(k, v) : null;
    if (err) { errors.push(err); continue; }
    await setSecret(k, v || null);
    saved.push(k);
  }
  return NextResponse.json({ ok: errors.length === 0, saved, errors }, { status: errors.length ? 400 : 200 });
}
