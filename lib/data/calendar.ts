import type { CalEvent } from "../types";
import { fredReleaseDates } from "./fred";

/** US Eastern time -> UTC ms, applying US DST rules (2nd Sun Mar – 1st Sun Nov). */
export function etToUtc(date: string, hh: number, mm: number): number {
  const [y, m, d] = date.split("-").map(Number);
  const nthSunday = (month: number, n: number) => {
    const first = new Date(Date.UTC(y, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + 7 * (n - 1);
  };
  const dstStart = Date.UTC(y, 2, nthSunday(2, 2), 7); // 2am ET = 7:00 UTC
  const dstEnd = Date.UTC(y, 10, nthSunday(10, 1), 6); // 2am EDT = 6:00 UTC
  const asStd = Date.UTC(y, m - 1, d, hh + 5, mm);
  const isDst = asStd >= dstStart && asStd < dstEnd;
  return Date.UTC(y, m - 1, d, hh + (isDst ? 4 : 5), mm);
}

// Scheduled releases taken from FRED's release calendar (dates incl. future scheduled dates).
export const RELEASES = [
  { kind: "CPI", releaseId: 10, title: "US CPI", et: [8, 30] as const },
  { kind: "NFP", releaseId: 50, title: "US Employment Situation (NFP)", et: [8, 30] as const },
  { kind: "PCE", releaseId: 54, title: "US Personal Income & Outlays (PCE)", et: [8, 30] as const },
  { kind: "GDP", releaseId: 53, title: "US GDP", et: [8, 30] as const },
  { kind: "FOMC", releaseId: 101, title: "FOMC rate decision", et: [14, 0] as const },
];

// FOMC decision days published by the Federal Reserve (fallback + forward schedule).
// 2027 reflects the revised schedule announced 12 Nov 2026 (Oct 26–27 meeting has no policy decision).
export const FOMC_DECISIONS = [
  "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17", "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
  "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09", "2027-07-28", "2027-09-15", "2027-11-17",
  "2028-01-26",
];

export async function buildCalendar(): Promise<{ events: CalEvent[]; notes: string[] }> {
  const events: CalEvent[] = [];
  const notes: string[] = [];
  for (const r of RELEASES) {
    try {
      let dates = await fredReleaseDates(r.releaseId);
      if (r.kind === "FOMC") {
        // sanity check: a FOMC calendar has ~8 dates/year; otherwise discard
        const recent = dates.filter((d) => d >= "2015-01-01" && d < "2026-01-01");
        const perYear = recent.length / 11;
        if (perYear < 6 || perYear > 14) {
          notes.push(`FRED release ${r.releaseId} did not look like an FOMC calendar (${perYear.toFixed(1)}/yr) — using hard-coded schedule only`);
          dates = [];
        }
      }
      for (const d of dates) events.push({ kind: r.kind, ts: etToUtc(d, r.et[0], r.et[1]), title: r.title, impact: "high", source: `FRED release ${r.releaseId}` });
    } catch (e: any) {
      notes.push(`${r.kind}: ${e.message}`);
    }
  }
  for (const d of FOMC_DECISIONS) {
    const ts = etToUtc(d, 14, 0);
    if (!events.some((e) => e.kind === "FOMC" && Math.abs(e.ts - ts) < 36e5 * 30))
      events.push({ kind: "FOMC", ts, title: "FOMC rate decision", impact: "high", source: "federalreserve.gov schedule" });
  }
  events.sort((a, b) => a.ts - b.ts);
  return { events, notes };
}
