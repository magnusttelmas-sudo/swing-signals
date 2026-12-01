import pg from "pg";
import { SCHEMA_SQL } from "./schema";
import { env } from "./config";

const g = globalThis as unknown as { __aurumPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!g.__aurumPool) {
    const url = env.databaseUrl();
    if (!url) throw new Error("DATABASE_URL is not set");
    const local = /localhost|127\.0\.0\.1/.test(url);
    g.__aurumPool = new pg.Pool({
      connectionString: url,
      max: 4,
      ssl: local || /sslmode=disable/.test(url) ? undefined : { rejectUnauthorized: false },
    });
  }
  return g.__aurumPool;
}

export async function q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await pool().query(sql, params as any[]);
  return r.rows as T[];
}

export async function q1<T = any>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

export async function migrate() {
  await pool().query(SCHEMA_SQL);
}

export async function getAnalytics<T = any>(key: string): Promise<{ value: T; updated_at: string } | null> {
  return q1(`SELECT value, updated_at FROM analytics WHERE key=$1`, [key]);
}
export async function setAnalytics(key: string, value: unknown) {
  await q(
    `INSERT INTO analytics(key,value,updated_at) VALUES($1,$2,now())
     ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`,
    [key, JSON.stringify(value)],
  );
}

export async function logJob<T>(job: string, fn: () => Promise<T>): Promise<T> {
  const row = await q1<{ id: number }>(`INSERT INTO job_log(job) VALUES($1) RETURNING id`, [job]);
  try {
    const out = await fn();
    const msg = typeof out === "string" ? out : JSON.stringify(out)?.slice(0, 4000);
    await q(`UPDATE job_log SET finished_at=now(), ok=true, message=$2 WHERE id=$1`, [row!.id, msg]);
    return out;
  } catch (e: any) {
    await q(`UPDATE job_log SET finished_at=now(), ok=false, message=$2 WHERE id=$1`, [row!.id, String(e?.stack ?? e).slice(0, 4000)]);
    throw e;
  }
}
