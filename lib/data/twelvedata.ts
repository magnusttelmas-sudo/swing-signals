import { SYMBOL, type TF } from "../config";
import { secret } from "../secrets";
import { type Bar, DataUnavailableError } from "../types";

const BASE = "https://api.twelvedata.com";

// Free plan: 8 credits/minute, 800/day. Simple in-process limiter.
const calls: number[] = [];
async function throttle(perMinute = Number(process.env.TD_RATE_PER_MIN ?? 8)) {
  for (;;) {
    const now = Date.now();
    while (calls.length && now - calls[0] > 61_000) calls.shift();
    if (calls.length < perMinute) break;
    await new Promise((r) => setTimeout(r, 61_000 - (now - calls[0]) + 50));
  }
  calls.push(Date.now());
}

export function parseTdDatetime(s: string): number {
  // "2024-01-02 13:05:00" or "2024-01-02" — requested with timezone=UTC
  const iso = s.length <= 10 ? `${s}T00:00:00Z` : `${s.replace(" ", "T")}Z`;
  return Date.parse(iso);
}

export interface TdOptions {
  outputsize?: number;
  startDate?: string; // "YYYY-MM-DD HH:mm:ss" UTC
  endDate?: string;
}

export async function tdTimeSeries(interval: TF, opts: TdOptions = {}, retried = false): Promise<Bar[]> {
  const key = await secret("twelvedata", "TWELVEDATA_API_KEY");
  if (!key) throw new DataUnavailableError("Twelve Data API key not set (Settings → API keys)");
  await throttle();
  const p = new URLSearchParams({
    symbol: SYMBOL,
    interval,
    timezone: "UTC",
    order: "asc",
    outputsize: String(Math.min(5000, opts.outputsize ?? 5000)),
    apikey: key,
  });
  if (opts.startDate) p.set("start_date", opts.startDate);
  if (opts.endDate) p.set("end_date", opts.endDate);
  const res = await fetch(`${BASE}/time_series?${p}`, { cache: "no-store" });
  const j: any = await res.json().catch(() => ({}));
  if (j.status === "error" || !Array.isArray(j.values)) {
    // code 400 "No data is available on the specified dates" is not fatal
    if (/no data/i.test(j.message ?? "")) return [];
    // per-minute credit limit (e.g. another instance used credits): wait for the window to reset, retry once
    if (!retried && (j.code === 429 || /credits|rate limit|too many/i.test(j.message ?? ""))) {
      await new Promise((r) => setTimeout(r, 62_000));
      return tdTimeSeries(interval, opts, true);
    }
    throw new DataUnavailableError(`Twelve Data ${interval}: ${j.message ?? res.status}`);
  }
  return (j.values as any[])
    .map((v) => ({
      t: parseTdDatetime(v.datetime),
      o: +v.open, h: +v.high, l: +v.low, c: +v.close,
      v: v.volume != null && +v.volume > 0 ? +v.volume : null,
      src: "twelvedata",
    }))
    .filter((b) => Number.isFinite(b.t) && Number.isFinite(b.c) && b.h >= b.l)
    .sort((a, b) => a.t - b.t);
}

export function fmtTd(ms: number) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}
