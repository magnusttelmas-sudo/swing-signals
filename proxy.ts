import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, verifySession } from "./lib/auth";
import { passwordConfigured } from "./lib/secrets";

const PUBLIC = [/^\/login/, /^\/setup/, /^\/api\/auth/, /^\/api\/setup/, /^\/api\/cron\//, /^\/sw\.js$/, /^\/manifest\.webmanifest$/, /^\/icon/];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();
  let configured = false;
  try { configured = await passwordConfigured(); }
  catch { return new NextResponse("Database not reachable — check DATABASE_URL.", { status: 503 }); }
  if (!configured) {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "set a password first" }, { status: 401 });
    return NextResponse.redirect(new URL("/setup", req.url));
  }
  if (await verifySession(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
