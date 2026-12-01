// Session-protected (proxy.ts). Stores API keys in the app database; values are never sent back.
import { NextResponse } from "next/server";
import { setSecret } from "@/lib/secrets";
const ALLOWED = ["twelvedata", "fred", "anthropic", "resend", "email_to"] as const;
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  for (const k of ALLOWED) if (typeof b[k] === "string") await setSecret(k, b[k].trim() || null);
  return NextResponse.json({ ok: true });
}
