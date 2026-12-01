import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, verifySession, authEnabled } from "./lib/auth";

const PUBLIC = [/^\/login/, /^\/api\/auth/, /^\/api\/cron\//, /^\/sw\.js$/, /^\/manifest\.webmanifest$/, /^\/icon/, /^\/apple-icon/];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (PUBLIC.some((r) => r.test(pathname))) return NextResponse.next();
  if (!authEnabled()) {
    // No password configured: allowed for local development only.
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_NO_AUTH !== "1")
      return new NextResponse("Set APP_PASSWORD (and SESSION_SECRET) in your environment to use Aurum.", { status: 503 });
    return NextResponse.next();
  }
  if (await verifySession(req.cookies.get(COOKIE)?.value)) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
