// Historical backfill, split into parts so each fits inside one serverless call (≤ 7 Twelve Data
// credits per part, the free plan allows 8/minute). Parts: daily → 1h → 15min → 5min → 1min.
import { tdTimeSeries, fmtTd } from "../data/twelvedata";
import { yahooDaily } from "../data/yahoo";
import { aggregate, firstBarTs, loadBars, normalizeDaily, rebuildWeekly, upsertBars } from "../data/store";
import { median } from "../quant/stats";
import type { TF } from "../config";

export const BACKFILL_PARTS = ["1day", "1h", "15min", "5min", "1min"] as const;
export type BackfillPart = (typeof BACKFILL_PARTS)[number];
const YEARS: Record<Exclude<BackfillPart, "1day">, number> = { "1h": 5, "15min": 1.3, "5min": 0.25, "1min": 0.02 };
const MAX_PAGES = 7;

export async function backfill(log: (s: string) => void = console.log) {
  for (const p of BACKFILL_PARTS) await backfillPart(p, log);
}

export async function backfillPart(part: BackfillPart, log: (s: string) => void = console.log): Promise<string> {
  if (part === "1day") return backfillDaily(log);
  const stopAt = Date.now() - YEARS[part] * 365.25 * 864e5;
  // resume from the oldest stored bar if earlier pages already ran
  const have = await firstBarTs(part);
  let end = have && have < Date.now() - 864e5 * 2 ? have - 60_000 : Date.now();
  let total = 0;
  for (let page = 0; page < MAX_PAGES && end > stopAt; page++) {
    const bars = await tdTimeSeries(part, { endDate: fmtTd(end), outputsize: 5000 });
    if (!bars.length) break;
    await upsertBars(part, bars, "twelvedata");
    total += bars.length;
    if (bars[0].t >= end) break;
    end = bars[0].t - 60_000;
  }
  if (part === "1h") {
    await upsertBars("4h", aggregate(await loadBars("1h"), "4h", "agg:1h"));
  }
  const first = await firstBarTs(part);
  const msg = `${part}: +${total} bars, history now from ${first ? new Date(first).toISOString().slice(0, 10) : "—"}${end > stopAt && total ? " (run again to go further back)" : ""}`;
  log(msg);
  return msg;
}

async function backfillDaily(log: (s: string) => void) {
  let end = Date.now(), dTotal = 0;
  for (let page = 0; page < 6 && end > Date.UTC(2004, 0, 1); page++) {
    const raw = await tdTimeSeries("1day", { endDate: fmtTd(end), startDate: "2004-01-01 00:00:00", outputsize: 5000 });
    if (!raw.length) break;
    await upsertBars("1day", normalizeDaily(raw), "twelvedata");
    dTotal += raw.length;
    if (raw[0].t >= end) break;
    end = raw[0].t - 864e5;
  }
  const first = await firstBarTs("1day");
  let extra = "";
  // If spot history starts after 2011, extend backwards with COMEX futures (GC=F), ratio-adjusted.
  // Yahoo blocks most cloud IPs (incl. Vercel); failure here is harmless.
  if (!first || first > Date.UTC(2011, 0, 1)) {
    try {
      const gc = await yahooDaily("GC=F", 2004);
      const spot = new Map((await loadBars("1day")).map((b) => [b.t, b.c]));
      const ratios = gc.filter((b) => spot.has(b.t)).slice(0, 40).map((b) => spot.get(b.t)! / b.c);
      if (ratios.length >= 10) {
        const k = median(ratios);
        const older = gc.filter((b) => !first || b.t < first).map((b) => ({ ...b, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k }));
        await upsertBars("1day", older, "yahoo:GC=F(adj)");
        extra = `; extended with ${older.length} ratio-adjusted COMEX futures bars`;
      }
    } catch (e: any) { extra = `; futures extension skipped (${e.message})`; }
  }
  await rebuildWeekly();
  const f2 = await firstBarTs("1day");
  const msg = `1day: ${dTotal} bars from Twelve Data, history from ${f2 ? new Date(f2).toISOString().slice(0, 10) : "—"}${extra}`;
  log(msg);
  return msg;
}
