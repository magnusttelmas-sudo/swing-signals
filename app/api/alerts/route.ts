import { NextResponse } from "next/server";
import { q } from "@/lib/db";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  if (b.action === "read-all") await q(`UPDATE alerts SET read=true WHERE NOT read`);
  return NextResponse.json({ ok: true });
}
