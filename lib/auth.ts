// Single-user password auth with an HMAC-signed session cookie (Web Crypto: works in proxy + routes).
export const COOKIE = "aurum_session";
const enc = new TextEncoder();

async function hmac(secret: string, msg: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const secret = () => process.env.SESSION_SECRET || process.env.CRON_SECRET || process.env.APP_PASSWORD || "";

export async function makeSession(days = 30) {
  const exp = Date.now() + days * 864e5;
  return `${exp}.${await hmac(secret(), `aurum:${exp}`)}`;
}
export async function verifySession(v: string | undefined) {
  if (!v || !secret()) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = await hmac(secret(), `aurum:${exp}`);
  if (good.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
export function authEnabled() { return !!process.env.APP_PASSWORD; }

export function cronAuthorized(req: Request) {
  const s = process.env.CRON_SECRET;
  if (!s) return false;
  const h = req.headers.get("authorization") ?? "";
  const qs = new URL(req.url).searchParams.get("key");
  return h === `Bearer ${s}` || qs === s;
}
