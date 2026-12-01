import { NextResponse } from "next/server";
import { COOKIE, makeSession } from "@/lib/auth";
import { passwordConfigured, checkSetupCode, setPassword, clearSetupCode } from "@/lib/secrets";
import { migrate } from "@/lib/db";

export async function POST(req: Request) {
  await migrate();
  const base = new URL(req.url);
  if (await passwordConfigured()) return NextResponse.redirect(new URL("/login", base), 303);
  const f = await req.formData();
  const code = String(f.get("code") ?? ""), pw = String(f.get("password") ?? ""), pw2 = String(f.get("password2") ?? "");
  const back = (e: string) => NextResponse.redirect(new URL(`/setup?e=${e}`, base), 303);
  if (!(await checkSetupCode(code))) { await new Promise((r) => setTimeout(r, 800)); return back("code"); }
  if (pw.length < 10) return back("short");
  if (pw !== pw2) return back("match");
  await setPassword(pw);
  await clearSetupCode();
  const res = NextResponse.redirect(new URL("/settings", base), 303);
  res.cookies.set(COOKIE, await makeSession(), { httpOnly: true, secure: base.protocol === "https:", sameSite: "lax", path: "/", maxAge: 30 * 86400 });
  return res;
}
