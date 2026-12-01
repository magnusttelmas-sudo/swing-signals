// One-off / occasional historical backfill. Needs ~25 Twelve Data credits (≈4 min at 8/min).
import { tdTimeSeries, fmtTd } from "../data/twelvedata";
import { yahooDaily } from "../data/yahoo";
import { aggregate, firstBarTs, loadBars, normalizeDaily, rebuildWeekly, upsertBars } from "../data/store";
import { median } from "../quant/stats";
import type { TF } from "../config";

const DEFAULT_YEARS: Partial<Record<TF, number>> = { "1h": 5, "15min": 1.5, "5min": 0.25, "1min": 0.02 };

export async function backfill(log: (s: string) => void = console.log, years = DEFAULT_YEARS) {
  // ---------- daily: Twelve Data spot, paged backwards to 2004
  let end = Date.now(), dTotal = 0;
  for (let page = 0; page < 6 && end > Date.UTC(2004, 0, 1); page++) {
    const raw = await tdTimeSeries("1day", { endDate: fmtTd(end), startDate: "2004-01-01 00:00:00", outputsize: 5000 });
    if (!raw.length) break;
    await upsertBars("1day", normalizeDaily(raw), "twelvedata");
    dTotal += raw.length;
    if (raw[0].t >= end) break;
    end = raw[0].t - 864e5;
  }
  const d1 = await firstBarTs("1day");
  log(`daily: ${dTotal} bars from Twelve Data (from ${d1 ? new Date(d1).toISOString().slice(0, 10) : "none"})`);
  // If spot history is shorter than ~15 years, extend backwards with COMEX futures (GC=F), ratio-adjusted.
  const first = await firstBarTs("1day");
  if (!first || first > Date.UTC(2011, 0, 1)) {
    try {
      const gc = await yahooDaily("GC=F", 2004);
      const spot = new Map((await loadBars("1day")).map((b) => [b.t, b.c]));
      const ratios = gc.filter((b) => spot.has(b.t)).slice(0, 40).map((b) => spot.get(b.t)! / b.c);
      if (ratios.length >= 10) {
        const k = median(ratios);
        const older = gc.filter((b) => !first || b.t < first).map((b) => ({ ...b, o: b.o * k, h: b.h * k, l: b.l * k, c: b.c * k, v: b.v }));
        await upsertBars("1day", older, "yahoo:GC=F(adj)");
        log(`daily: extended with ${older.length} ratio-adjusted COMEX futures bars (k=${k.toFixed(4)})`);
      }
    } catch (e: any) { log(`daily: Yahoo extension skipped (${e.message})`); }
  }
  await rebuildWeekly();
  // ---------- intraday: page backwards in 5000-bar chunks
  for (const tf of ["1h", "15min", "5min", "1min"] as TF[]) {
    const y = years[tf];
    if (!y) continue;
    const stopAt = Date.now() - y * 365.25 * 864e5;
    let end = Date.now(), total = 0;
    for (let page = 0; page < 20 && end > stopAt; page++) {
      const bars = await tdTimeSeries(tf, { endDate: fmtTd(end), outputsize: 5000 });
      if (!bars.length) break;
      await upsertBars(tf, bars, "twelvedata");
      total += bars.length;
      if (bars[0].t >= end) break;
      end = bars[0].t - 60_000;
    }
    log(`${tf}: ${total} bars`);
    if (tf === "1h") {
      const h = await loadBars("1h");
      await upsertBars("4h", aggregate(h, "4h", "agg:1h"));
      log(`4h: rebuilt from 1h`);
    }
  }
}
