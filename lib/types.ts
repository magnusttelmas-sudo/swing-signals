export interface Bar {
  t: number; // bar open time, ms since epoch (UTC)
  o: number;
  h: number;
  l: number;
  c: number;
  v?: number | null;
  src?: string;
}

export interface MacroPoint {
  date: string; // YYYY-MM-DD
  value: number;
}

export interface CalEvent {
  kind: string;
  ts: number;
  title: string;
  impact: "high" | "medium";
  source: string;
}

export class DataUnavailableError extends Error {}
