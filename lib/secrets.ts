// App secrets: environment variables win; otherwise they live in the app's own database
// (settings table, protected by row-level security). Internal secrets (session signing key,
// cron key, web-push keys) are generated automatically on first use, so nobody has to copy them.
import { randomBytes, scryptSync, timingSafeEqual, createHash, generateKeyPairSync } from "node:crypto";
import { q, q1 } from "./db";

const cache = new Map<string, { v: string | null; at: number }>();
const TTL = 60_000;

async function dbGet(name: string): Promise<string | null> {
  const r = await q1<{ value: any }>(`SELECT value FROM settings WHERE key=$1`, [`secret:${name}`]);
  return typeof r?.value === "string" ? r.value : null;
}
export async function setSecret(name: string, value: string | null) {
  if (value == null || value === "") await q(`DELETE FROM settings WHERE key=$1`, [`secret:${name}`]);
  else await q(`INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value`, [`secret:${name}`, JSON.stringify(value)]);
  cache.delete(name);
}
async function cached(name: string, load: () => Promise<string | null>) {
  const c = cache.get(name);
  if (c && Date.now() - c.at < TTL) return c.v;
  const v = await load();
  // only cache values that exist: "not set yet" must be re-checked, because the proxy and the route
  // that sets a value run in separate module instances
  if (v != null) cache.set(name, { v, at: Date.now() });
  return v;
}
/** Read an optional secret: env var first, then database. */
export async function secret(name: "twelvedata" | "fred" | "anthropic" | "resend" | "email_to" | "telegram_token" | "telegram_chat", envName: string): Promise<string> {
  const e = process.env[envName];
  if (e) return e;
  try { return (await cached(name, () => dbGet(name))) ?? ""; } catch { return ""; }
}
/** Read or create an internal secret. */
async function internal(name: string, envName: string | null, make: () => string): Promise<string> {
  if (envName && process.env[envName]) return process.env[envName]!;
  const v = await cached(name, async () => {
    const have = await dbGet(name);
    if (have) return have;
    await q(`INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO NOTHING`, [`secret:${name}`, JSON.stringify(make())]);
    return dbGet(name);
  });
  return v!;
}
export const sessionKey = () => internal("session", "SESSION_SECRET", () => randomBytes(32).toString("hex"));
export const cronKey = () => internal("cron", "CRON_SECRET", () => randomBytes(24).toString("hex"));
export async function vapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  if (process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
    return { publicKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  const raw = await internal("vapid", null, () => {
    // web-push's key generator (P-256), done with node:crypto to avoid importing web-push here
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pub = publicKey.export({ format: "jwk" }) as any, prv = privateKey.export({ format: "jwk" }) as any;
    const b = (s: string) => Buffer.from(s, "base64url");
    const pubRaw = Buffer.concat([Buffer.from([4]), b(pub.x), b(pub.y)]).toString("base64url");
    return JSON.stringify({ publicKey: pubRaw, privateKey: prv.d });
  });
  return JSON.parse(raw);
}

// ---------- login password (env APP_PASSWORD, or a scrypt hash stored in the DB)
export async function passwordConfigured() {
  if (process.env.APP_PASSWORD) return true;
  return !!(await cached("password", () => dbGet("password")));
}
export async function checkPassword(pw: string) {
  if (process.env.APP_PASSWORD) {
    const a = createHash("sha256").update(pw).digest(), b = createHash("sha256").update(process.env.APP_PASSWORD).digest();
    return timingSafeEqual(a, b);
  }
  const stored = await dbGet("password");
  if (!stored) return false;
  const [salt, hash] = stored.split(":");
  const h = scryptSync(pw, Buffer.from(salt, "hex"), 64);
  return timingSafeEqual(h, Buffer.from(hash, "hex"));
}
export async function setPassword(pw: string) {
  const salt = randomBytes(16);
  await setSecret("password", `${salt.toString("hex")}:${scryptSync(pw, salt, 64).toString("hex")}`);
}
/** One-time setup code (stored as a SHA-256 hash) that must be entered to create the first password. */
export async function checkSetupCode(code: string) {
  const stored = await dbGet("setup_code_sha256");
  if (!stored) return process.env.NODE_ENV !== "production"; // local dev: no code needed
  const a = createHash("sha256").update(code.trim()).digest("hex");
  return a.length === stored.length && timingSafeEqual(Buffer.from(a), Buffer.from(stored));
}
export async function clearSetupCode() { await setSecret("setup_code_sha256", null); }
