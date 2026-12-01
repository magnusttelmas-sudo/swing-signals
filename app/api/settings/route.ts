import { NextResponse } from "next/server";
import { getAlertSettings, getRiskSettings, getCosts, setSetting } from "@/lib/notify/settings";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ alerts: await getAlertSettings(), risk: await getRiskSettings(), costs: await getCosts() });
}
export async function POST(req: Request) {
  const b = await req.json();
  for (const k of ["alerts", "risk", "costs"] as const) if (b[k] && typeof b[k] === "object") await setSetting(k, b[k]);
  return NextResponse.json({ ok: true });
}
