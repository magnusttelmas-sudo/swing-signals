// Central configuration. Secrets are only ever read server-side from process.env.

export type TF = "1min" | "5min" | "15min" | "1h" | "4h" | "1day" | "1week";
export const TIMEFRAMES: TF[] = ["1min", "5min", "15min", "1h", "4h", "1day", "1week"];
export const TF_MINUTES: Record<TF, number> = {
  "1min": 1, "5min": 5, "15min": 15, "1h": 60, "4h": 240, "1day": 1440, "1week": 10080,
};

export type Horizon = "intraday" | "short" | "swing";
export const HORIZONS: { id: Horizon; label: string; tfs: TF[]; desc: string }[] = [
  { id: "intraday", label: "Scalp / intraday", tfs: ["15min", "1h"], desc: "minutes to hours" },
  { id: "short", label: "Short-term", tfs: ["4h"], desc: "1–3 days" },
  { id: "swing", label: "Swing", tfs: ["1day"], desc: "1–4 weeks" },
];
export function horizonOf(tf: TF): Horizon {
  return HORIZONS.find((h) => h.tfs.includes(tf))?.id ?? "swing";
}

export const SYMBOL = "XAU/USD";
export const OZ_PER_LOT = 100; // 1 standard XAU/USD lot = 100 troy oz

/** Default trading-cost model (USD per oz). Editable in Settings. */
export const DEFAULT_COSTS = {
  spread: 0.3, // round-trip spread paid once (half on entry, half on exit)
  slippage: 0.1, // per side
  commissionPerLot: 0, // USD per lot per side
};

export const env = {
  databaseUrl: () => process.env.DATABASE_URL ?? "",
  twelveDataKey: () => process.env.TWELVEDATA_API_KEY ?? "",
  fredKey: () => process.env.FRED_API_KEY ?? "",
  anthropicKey: () => process.env.ANTHROPIC_API_KEY ?? "",
  anthropicModel: () => process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
  cronSecret: () => process.env.CRON_SECRET ?? "",
  appPassword: () => process.env.APP_PASSWORD ?? "",
  sessionSecret: () => process.env.SESSION_SECRET ?? process.env.CRON_SECRET ?? "",
  vapidPublic: () => process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "",
  vapidPrivate: () => process.env.VAPID_PRIVATE_KEY ?? "",
  vapidSubject: () => process.env.VAPID_SUBJECT ?? "mailto:alerts@example.com",
  resendKey: () => process.env.RESEND_API_KEY ?? "",
  emailFrom: () => process.env.ALERT_EMAIL_FROM ?? "Aurum <onboarding@resend.dev>",
  emailTo: () => process.env.ALERT_EMAIL_TO ?? "",
  smtpUrl: () => process.env.SMTP_URL ?? "",
  appUrl: () => process.env.APP_URL ?? "",
};

/** How long each stored timeframe is retained (days). null = forever. */
export const RETENTION_DAYS: Record<TF, number | null> = {
  "1min": 30, "5min": 400, "15min": 1500, "1h": null, "4h": null, "1day": null, "1week": null,
};
