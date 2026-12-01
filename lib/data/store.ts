import { q, q1 } from "../db";
import { RETENTION_DAYS, TF_MINUTES, TIMEFRAMES, type TF } from "../config";
import type { Bar, MacroPoint, CalEvent } from "../types";

export async function upsertBars(tf: TF, bars: Bar[], source?: string) {
  for (let k = 0; k < bars.length; k += 2000) {
    const chunk = bars.slice(k, k + 2000);
    await q(
      `INSERT INTO bars(tf,ts,open,high,low,close,volume,source)
       SELECT $1, to_timestamp(t/1000.0), o,h,l,c,v,s
       FROM unnest($2::float8[],$3::float8[],$4::float8[],$5::float8[],$6::float8[],$7::float8[],$8::text[]) AS x(t,o,h,l,c,v,s)
       ON CONFLICT (tf,ts) DO UPDATE SET open=EXCLUDED.open, high=EXCLUDED.high, low=EXCLUDED.low,
         close=EXCLUDED.close, volume=EXCLUDED.volume, source=EXCLUDED.source`,
      [
        tf,
        chunk.map((b) => b.t), chunk.map((b) => b.o), chunk.map((b) => b.h), chunk.map((b) => b.l), chunk.map((b) => b.c),
        chunk.map((b) => (b.v ?? null) as any), chunk.map((b) => source ?? b.src ?? "unknown"),
      ],
    );
  }
}

export async function loadBars(tf: TF, opts: { from?: number; to?: number; limit?: number } = {}): Promise<Bar[]> {
  const conds = ["tf=$1"];
  const params: unknown[] = [tf];
  if (opts.from != null) { params.push(new Date(opts.from)); conds.push(`ts >= $${params.length}`); }
  if (opts.to != null) { params.push(new Date(opts.to)); conds.push(`ts <= $${params.length}`); }
  let sql = `SELECT extract(epoch from ts)*1000 AS t, open o, high h, low l, close c, volume v, source src FROM bars WHERE ${conds.join(" AND ")}`;
  if (opts.limit) { sql = `SELECT * FROM (${sql} ORDER BY ts DESC LIMIT ${Math.floor(opts.limit)}) z ORDER BY t ASC`; }
  else sql += " ORDER BY ts ASC";
  const rows = await q<any>(sql, params);
  return rows.map((r) => ({ t: Number(r.t), o: r.o, h: r.h, l: r.l, c: r.c, v: r.v, src: r.src }));
}

export async function lastBarTs(tf: TF): Promise<number | null> {
  const r = await q1<{ t: string }>(`SELECT extract(epoch from max(ts))*1000 AS t FROM bars WHERE tf=$1`, [tf]);
  return r?.t ? Number(r.t) : null;
}
export async function firstBarTs(tf: TF): Promise<number | null> {
  const r = await q1<{ t: string }>(`SELECT extract(epoch from min(ts))*1000 AS t FROM bars WHERE tf=$1`, [tf]);
  return r?.t ? Number(r.t) : null;
}

/** Bucket start for a timestamp. Intraday buckets aligned to UTC epoch; weeks start Monday 00:00 UTC. */
export function bucketStart(t: number, tf: TF): number {
  if (tf === "1week") {
    const d = new Date(t);
    const day = (d.getUTCDay() + 6) % 7; // Monday=0
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
  }
  const ms = TF_MINUTES[tf] * 60_000;
  return Math.floor(t / ms) * ms;
}

/** Aggregate ascending bars into a higher timeframe. */
export function aggregate(bars: Bar[], tf: TF, src = "agg"): Bar[] {
  const out: Bar[] = [];
  let cur: Bar | null = null;
  for (const b of bars) {
    const k = bucketStart(b.t, tf);
    if (!cur || cur.t !== k) {
      if (cur) out.push(cur);
      cur = { t: k, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v ?? null, src };
    } else {
      cur.h = Math.max(cur.h, b.h);
      cur.l = Math.min(cur.l, b.l);
      cur.c = b.c;
      if (b.v != null) cur.v = (cur.v ?? 0) + b.v;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Spot gold trades Sunday evening; merge weekend daily bars into the following Monday. */
export function normalizeDaily(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  let carry = null as Bar | null;
  for (const b of bars) {
    const dow = new Date(b.t).getUTCDay();
    if (dow === 0 || dow === 6) {
      const prev: Bar | null = carry;
      carry = prev ? { t: prev.t, o: prev.o, h: Math.max(prev.h, b.h), l: Math.min(prev.l, b.l), c: b.c, src: prev.src } : { ...b };
      continue;
    }
    if (carry) {
      out.push({ ...b, o: carry.o, h: Math.max(b.h, carry.h), l: Math.min(b.l, carry.l) });
      carry = null;
    } else out.push(b);
  }
  return out;
}

/** Re-aggregate higher intraday timeframes from 1-minute data for the window starting at `from`. */
export async function reaggregateFrom1m(from: number) {
  const start = bucketStart(from, "4h");
  const m1 = await loadBars("1min", { from: start });
  if (!m1.length) return;
  for (const tf of ["5min", "15min", "1h", "4h"] as TF[]) {
    // never overwrite a bucket whose beginning is not covered by 1-minute data (would create a partial bar)
    await upsertBars(tf, aggregate(m1, tf, "agg:1min").filter((b) => b.t >= m1[0].t));
  }
}

export async function rebuildWeekly() {
  const d = await loadBars("1day");
  await q(`DELETE FROM bars WHERE tf='1week'`);
  await upsertBars("1week", aggregate(d, "1week", "agg:1day"));
}

export async function pruneBars() {
  for (const tf of TIMEFRAMES) {
    const days = RETENTION_DAYS[tf];
    if (days) await q(`DELETE FROM bars WHERE tf=$1 AND ts < now() - ($2 || ' days')::interval`, [tf, String(days)]);
  }
}

export async function upsertMacro(seriesId: string, pts: MacroPoint[], source: string) {
  for (let k = 0; k < pts.length; k += 3000) {
    const c = pts.slice(k, k + 3000);
    await q(
      `INSERT INTO macro_series(series_id,date,value,source)
       SELECT $1, d::date, v, $4 FROM unnest($2::text[], $3::float8[]) AS x(d,v)
       ON CONFLICT(series_id,date) DO UPDATE SET value=EXCLUDED.value, source=EXCLUDED.source`,
      [seriesId, c.map((p) => p.date), c.map((p) => p.value), source],
    );
  }
}

export async function loadMacro(seriesId: string): Promise<MacroPoint[]> {
  const rows = await q<any>(`SELECT to_char(date,'YYYY-MM-DD') AS date, value FROM macro_series WHERE series_id=$1 ORDER BY date`, [seriesId]);
  return rows.map((r) => ({ date: r.date, value: r.value }));
}

export async function upsertEvents(events: CalEvent[]) {
  for (const e of events) {
    await q(
      `INSERT INTO events(kind,ts,title,impact,source) VALUES($1,to_timestamp($2/1000.0),$3,$4,$5)
       ON CONFLICT(kind,ts) DO UPDATE SET title=EXCLUDED.title, source=EXCLUDED.source`,
      [e.kind, e.ts, e.title, e.impact, e.source],
    );
  }
}

export async function loadEvents(opts: { from?: number; to?: number } = {}): Promise<CalEvent[]> {
  const rows = await q<any>(
    `SELECT kind, extract(epoch from ts)*1000 AS ts, title, impact, source FROM events
     WHERE ts >= to_timestamp($1/1000.0) AND ts <= to_timestamp($2/1000.0) ORDER BY ts`,
    [opts.from ?? 0, opts.to ?? 4102444800000],
  );
  return rows.map((r) => ({ ...r, ts: Number(r.ts) }));
}

export interface TfStatus { tf: TF; count: number; first: number | null; last: number | null; sources: string[]; ageMin: number | null; stale: boolean }

export async function dataStatus(): Promise<TfStatus[]> {
  const rows = await q<any>(
    `SELECT tf, count(*)::int AS n, extract(epoch from min(ts))*1000 AS first, extract(epoch from max(ts))*1000 AS last,
            array_agg(DISTINCT source) AS sources FROM bars GROUP BY tf`,
  );
  const now = Date.now();
  return TIMEFRAMES.map((tf) => {
    const r = rows.find((x) => x.tf === tf);
    const last = r?.last ? Number(r.last) : null;
    const closeAt = last != null ? last + TF_MINUTES[tf] * 60_000 : null;
    const ageMin = closeAt != null ? Math.max(0, (now - closeAt) / 60_000) : null;
    const dow = new Date(now).getUTCDay();
    const weekend = dow === 6 || (dow === 0 && new Date(now).getUTCHours() < 23) || (dow === 5 && new Date(now).getUTCHours() >= 22);
    const tol = tf === "1week" ? 60 * 24 * 9 : tf === "1day" ? 60 * 24 * 4 : Math.max(30, TF_MINUTES[tf] * 3);
    return {
      tf, count: r?.n ?? 0, first: r?.first ? Number(r.first) : null, last, sources: r?.sources ?? [],
      ageMin, stale: ageMin == null || (!weekend && ageMin > tol),
    };
  });
}
