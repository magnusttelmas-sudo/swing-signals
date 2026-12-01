import { NextResponse } from "next/server";
import { loadBars } from "@/lib/data/store";
export const dynamic = "force-dynamic";

// Live spot quote for the chart. gold-api.com is free and keyless, so it doesn't touch the Twelve Data quota.
let cache: { price: number; ts: number; at: number } | null = null; // shortcut: per-instance cache, fine at one viewer

export async function GET() {
  if (cache && Date.now() - cache.at < 4000) return NextResponse.json({ ...cache, src: "gold-api.com" });
  try {
    const j = await fetch("https://api.gold-api.com/price/XAU", { cache: "no-store", signal: AbortSignal.timeout(4000) }).then((r) => r.json());
    const price = Number(j.price);
    if (!Number.isFinite(price) || price <= 0) throw new Error("bad quote");
    cache = { price, ts: Date.parse(j.updatedAt) || Date.now(), at: Date.now() };
    return NextResponse.json({ ...cache, src: "gold-api.com" });
  } catch {
    // never invent a price: fall back to the last stored 1-minute close and say so
    const b = (await loadBars("1min", { limit: 1 }))[0];
    return NextResponse.json({ price: b?.c ?? null, ts: b?.t ?? null, src: "last stored 1m bar", stale: true });
  }
}
