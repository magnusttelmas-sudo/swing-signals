// PostgreSQL schema (idempotent). Applied automatically by migrate().
export const SCHEMA_SQL = String.raw`
-- Aurum gold research terminal — PostgreSQL schema (idempotent)

CREATE TABLE IF NOT EXISTS bars (
  tf      TEXT NOT NULL,              -- 1min 5min 15min 1h 4h 1day 1week
  ts      TIMESTAMPTZ NOT NULL,       -- bar OPEN time, UTC
  open    DOUBLE PRECISION NOT NULL,
  high    DOUBLE PRECISION NOT NULL,
  low     DOUBLE PRECISION NOT NULL,
  close   DOUBLE PRECISION NOT NULL,
  volume  DOUBLE PRECISION,           -- NULL = not available (spot FX has no centralised volume)
  source  TEXT NOT NULL,              -- twelvedata | yahoo:GC=F | agg:1min | agg:1day
  PRIMARY KEY (tf, ts)
);

CREATE TABLE IF NOT EXISTS macro_series (
  series_id TEXT NOT NULL,
  date      DATE NOT NULL,
  value     DOUBLE PRECISION NOT NULL,
  source    TEXT NOT NULL,
  PRIMARY KEY (series_id, date)
);

CREATE TABLE IF NOT EXISTS events (
  id      SERIAL PRIMARY KEY,
  kind    TEXT NOT NULL,              -- FOMC CPI NFP PCE GDP
  ts      TIMESTAMPTZ NOT NULL,       -- scheduled release time (UTC)
  title   TEXT NOT NULL,
  impact  TEXT NOT NULL DEFAULT 'high',
  source  TEXT NOT NULL,
  UNIQUE (kind, ts)
);

CREATE TABLE IF NOT EXISTS research_runs (
  id          SERIAL PRIMARY KEY,
  kind        TEXT NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  status      TEXT NOT NULL DEFAULT 'running',
  summary     JSONB
);

CREATE TABLE IF NOT EXISTS patterns (
  id          SERIAL PRIMARY KEY,
  run_id      INT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  key         TEXT NOT NULL,
  name        TEXT NOT NULL,
  family      TEXT NOT NULL,
  timeframe   TEXT NOT NULL,
  horizon     INT NOT NULL,
  direction   TEXT NOT NULL,          -- long | short (sign of in-sample effect)
  status      TEXT NOT NULL,          -- validated | promising | failed_oos | rejected | insufficient
  stats       JSONB NOT NULL,
  active_now  BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS patterns_run ON patterns(run_id);

CREATE TABLE IF NOT EXISTS strategy_versions (
  id           SERIAL PRIMARY KEY,
  strategy     TEXT NOT NULL,
  timeframe    TEXT NOT NULL,
  params       JSONB NOT NULL,
  params_hash  TEXT NOT NULL,
  run_id       INT REFERENCES research_runs(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason       TEXT NOT NULL,
  oos_metrics  JSONB NOT NULL,        -- walk-forward out-of-sample, after costs
  is_metrics   JSONB,                 -- best in-sample (for overfitting comparison)
  regimes      JSONB,
  active       BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS sv_active ON strategy_versions(strategy, timeframe, active);
CREATE UNIQUE INDEX IF NOT EXISTS sv_one_active ON strategy_versions(strategy, timeframe) WHERE active;

CREATE TABLE IF NOT EXISTS wf_trades (
  id          BIGSERIAL PRIMARY KEY,
  version_id  INT NOT NULL REFERENCES strategy_versions(id) ON DELETE CASCADE,
  side        TEXT NOT NULL,
  entry_ts    TIMESTAMPTZ NOT NULL,
  entry       DOUBLE PRECISION NOT NULL,
  exit_ts     TIMESTAMPTZ NOT NULL,
  exit        DOUBLE PRECISION NOT NULL,
  stop        DOUBLE PRECISION NOT NULL,
  target      DOUBLE PRECISION NOT NULL,
  r           DOUBLE PRECISION NOT NULL,
  outcome     TEXT NOT NULL,
  regime      TEXT
);
CREATE INDEX IF NOT EXISTS wf_trades_v ON wf_trades(version_id);

CREATE TABLE IF NOT EXISTS signals (
  id               SERIAL PRIMARY KEY,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  strategy         TEXT NOT NULL,
  version_id       INT REFERENCES strategy_versions(id) ON DELETE SET NULL,
  timeframe        TEXT NOT NULL,
  horizon          TEXT NOT NULL,      -- intraday | short | swing
  side             TEXT NOT NULL,      -- long | short
  bar_ts           TIMESTAMPTZ NOT NULL,
  price            DOUBLE PRECISION NOT NULL,
  entry_low        DOUBLE PRECISION NOT NULL,
  entry_high       DOUBLE PRECISION NOT NULL,
  stop             DOUBLE PRECISION NOT NULL,
  target           DOUBLE PRECISION NOT NULL,
  rr               DOUBLE PRECISION NOT NULL,
  tier             TEXT NOT NULL,      -- A | B | C
  model_confidence INT NOT NULL,
  stats            JSONB NOT NULL,
  explanation      JSONB NOT NULL,
  valid_until      TIMESTAMPTZ NOT NULL,
  max_hold_until   TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending', -- pending open won lost expired unfilled invalidated
  filled_at        TIMESTAMPTZ,
  fill_price       DOUBLE PRECISION,
  closed_at        TIMESTAMPTZ,
  exit_price       DOUBLE PRECISION,
  r_multiple       DOUBLE PRECISION,
  regime           TEXT,
  UNIQUE (strategy, timeframe, bar_ts, side)
);
CREATE INDEX IF NOT EXISTS signals_status ON signals(status);

CREATE TABLE IF NOT EXISTS assessments (
  id          SERIAL PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  bias        TEXT NOT NULL,
  payload     JSONB NOT NULL,
  narrative   TEXT,
  narrative_source TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id          SERIAL PRIMARY KEY,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  kind        TEXT NOT NULL,
  severity    TEXT NOT NULL,           -- high | medium | low
  title       TEXT NOT NULL,
  body        TEXT NOT NULL,
  payload     JSONB,
  dedupe_key  TEXT UNIQUE,
  delivered   JSONB NOT NULL DEFAULT '{}'::jsonb,
  read        BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE IF NOT EXISTS analytics (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key    TEXT PRIMARY KEY,
  value  JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint    TEXT PRIMARY KEY,
  keys        JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS job_log (
  id          BIGSERIAL PRIMARY KEY,
  job         TEXT NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  ok          BOOLEAN,
  message     TEXT
);
-- Lock tables against Supabase's auto-generated REST API (anon/authenticated keys).
-- The app connects as the table owner, which bypasses RLS, so nothing else changes.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bars','macro_series','events','research_runs','patterns','strategy_versions','wf_trades',
    'signals','assessments','alerts','analytics','settings','push_subscriptions','job_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
`;
