import { NextResponse } from "next/server";
import { raiseAlert } from "@/lib/notify/dispatch";
export async function POST() {
  const r = await raiseAlert({ kind: "system", severity: "high", title: "Aurum test notification", body: "If you can read this, alerts are working.\nBUY example · Entry 0.00 · SL 0.00 · TP 0.00", dedupeKey: `test:${Date.now()}` }, { forceDeliver: true });
  return NextResponse.json(r);
}
