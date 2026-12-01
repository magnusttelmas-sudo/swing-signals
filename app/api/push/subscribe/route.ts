import { NextResponse } from "next/server";
import { q } from "@/lib/db";
export async function POST(req: Request) {
  const s = await req.json();
  if (!s?.endpoint || !s?.keys) return NextResponse.json({ error: "bad subscription" }, { status: 400 });
  await q(`INSERT INTO push_subscriptions(endpoint, keys) VALUES($1,$2) ON CONFLICT(endpoint) DO UPDATE SET keys=EXCLUDED.keys`, [s.endpoint, JSON.stringify(s.keys)]);
  return NextResponse.json({ ok: true });
}
export async function DELETE(req: Request) {
  const s = await req.json().catch(() => ({}));
  if (s?.endpoint) await q(`DELETE FROM push_subscriptions WHERE endpoint=$1`, [s.endpoint]);
  return NextResponse.json({ ok: true });
}
