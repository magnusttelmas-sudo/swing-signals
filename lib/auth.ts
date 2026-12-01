// Single-user auth: password (env APP_PASSWORD or DB-stored scrypt hash) + HMAC-signed session cookie.
import { sessionKey, cronKey, passwordConfigured } from "./secrets";
export const COOKIE = "aurum_session";
const enc = new TextEncoder();

async function hmac(secret: string, msg: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(msg));
  return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export async function makeSession(days = 30) {
  const exp = Date.now() + days * 864e5;
  return `${exp}.${await hmac(await sessionKey(), `aurum:${exp}`)}`;
}
export async function verifySession(v: string | undefined) {
  if (!v) return false;
  const [exp, sig] = v.split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  let good: string;
  try { good = await hmac(await sessionKey(), `aurum:${exp}`); } catch { return false; }
  if (good.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0;
}
export const authEnabled = passwordConfigured;

export async function cronAuthorized(req: Request) {
  const h = req.headers.get("authorization") ?? "";
  const qs = new URL(req.url).searchParams.get("key");
  const s = await cronKey().catch(() => "");
  return !!s && (h === `Bearer ${s}` || qs === s);
}
