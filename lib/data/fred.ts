import { secret } from "../secrets";
import { DataUnavailableError, type MacroPoint } from "../types";

const BASE = "https://api.stlouisfed.org/fred";

/** Macro series used by the platform. lagDays = conservative publication lag used to avoid look-ahead. */
export const MACRO_SERIES: { id: string; name: string; freq: "D" | "M" | "W"; lagDays: number; unit: string; role: string }[] = [
  { id: "DFII10", name: "10Y real yield (TIPS)", freq: "D", lagDays: 1, unit: "%", role: "Opportunity cost of holding gold" },
  { id: "DGS10", name: "10Y Treasury yield", freq: "D", lagDays: 1, unit: "%", role: "Nominal rates" },
  { id: "T10YIE", name: "10Y breakeven inflation", freq: "D", lagDays: 1, unit: "%", role: "Inflation expectations" },
  { id: "DTWEXBGS", name: "Broad US dollar index (Fed)", freq: "D", lagDays: 1, unit: "index", role: "USD strength" },
  { id: "DFF", name: "Effective fed funds rate", freq: "D", lagDays: 1, unit: "%", role: "Policy rate" },
  { id: "VIXCLS", name: "VIX", freq: "D", lagDays: 1, unit: "index", role: "Risk sentiment" },
  { id: "CPIAUCSL", name: "CPI (all items)", freq: "M", lagDays: 45, unit: "index", role: "Inflation" },
  { id: "PCEPILFE", name: "Core PCE price index", freq: "M", lagDays: 60, unit: "index", role: "Fed's inflation gauge" },
  { id: "UNRATE", name: "Unemployment rate", freq: "M", lagDays: 35, unit: "%", role: "Labour market" },
  { id: "PAYEMS", name: "Nonfarm payrolls", freq: "M", lagDays: 35, unit: "k", role: "Labour market" },
];

export async function fredObservations(seriesId: string, start = "2004-01-01"): Promise<MacroPoint[]> {
  const key = await secret("fred", "FRED_API_KEY");
  if (!key) throw new DataUnavailableError("FRED API key not set (Settings → API keys)");
  const p = new URLSearchParams({ series_id: seriesId, api_key: key, file_type: "json", observation_start: start });
  const res = await fetch(`${BASE}/series/observations?${p}`, { cache: "no-store" });
  const j: any = await res.json();
  if (!Array.isArray(j.observations)) throw new Error(`FRED ${seriesId}: ${j.error_message ?? res.status}`);
  return j.observations
    .filter((o: any) => o.value !== "." && o.value !== "")
    .map((o: any) => ({ date: o.date, value: +o.value }));
}

export async function fredReleaseDates(releaseId: number): Promise<string[]> {
  const key = await secret("fred", "FRED_API_KEY");
  if (!key) throw new DataUnavailableError("FRED API key not set (Settings → API keys)");
  const p = new URLSearchParams({
    release_id: String(releaseId), api_key: key, file_type: "json",
    include_release_dates_with_no_data: "true", sort_order: "asc", limit: "10000",
    realtime_start: "2004-01-01", realtime_end: "9999-12-31",
  });
  const res = await fetch(`${BASE}/release/dates?${p}`, { cache: "no-store" });
  const j: any = await res.json();
  if (!Array.isArray(j.release_dates)) throw new Error(`FRED release ${releaseId}: ${j.error_message ?? res.status}`);
  return [...new Set<string>(j.release_dates.map((d: any) => d.date))];
}
