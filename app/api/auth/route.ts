import { NextResponse } from "next/server";
import { COOKIE, makeSession } from "@/lib/auth";

export async function POST(req: Request) {
  const form = await req.formData();
  const pw = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "/");
  const safeNext = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const base = new URL(req.url);
  if (!process.env.APP_PASSWORD || pw !== process.env.APP_PASSWORD) {
    await new Promise((r) => setTimeout(r, 600));
    return NextResponse.redirect(new URL(`/login?e=1&next=${encodeURIComponent(safeNext)}`, base), 303);
  }
  const res = NextResponse.redirect(new URL(safeNext, base), 303);
  res.cookies.set(COOKIE, await makeSession(), { httpOnly: true, secure: base.protocol === "https:", sameSite: "lax", path: "/", maxAge: 30 * 86400 });
  return res;
}
export async function DELETE() {
  const res = NextResponse.json({ ok: true });
  res.cookies.delete(COOKIE);
  return res;
}
