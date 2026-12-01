# Aurum: personal gold (XAU/USD) research terminal

A quantitative research, signal and alerting system for gold. It collects market and macro data, tests
which patterns have **actually** carried predictive value out of sample, issues trade signals only when
the evidence supports them, tracks every signal against reality, and alerts you by browser push and email.

It is built to say **NO TRADE** most of the time.

---

## 1. Architecture

```
            cron-job.org (every 5 min)            Vercel cron (daily 22:30 UTC)     GitHub Action (manual)
                     │                                       │                              │
                     ▼                                       ▼                              ▼
  ┌──────────── Next.js 16 app on Vercel (TypeScript) ─────────────────────────┐   backfill + research
  │ /api/cron/tick      ingest 1-min prices → re-aggregate 5m/15m/1h/4h →        │   (no time limit,
  │                     track open signals → new signals on closed bars →       │    Yahoo reachable)
  │                     market alerts → snapshot → analyst refresh              │
  │ /api/cron/research  macro + calendar → pattern discovery → walk-forward     │
  │                     tests → strategy versioning → macro/event/analog study  │
  │ Pages: Terminal · Chart · Analyst · Signals · Lab · Macro · Performance ·   │
  │        Alerts · Settings          (password-protected, PWA, phone-first)    │
  └───────────────┬──────────────────────────────────────────┬─────────────────┘
                  ▼                                          ▼
        PostgreSQL (Supabase free)          Twelve Data · FRED · Yahoo (fallback) · GDELT
                                            Web Push (VAPID) · Resend / SMTP · Anthropic (optional)
```

**Why one TypeScript codebase instead of Next.js + Python?** The same quant engine runs in the nightly
research job, in the 5-minute tick, and interactively in the Strategy Lab (the backtests you run from
the browser execute on the server in the same code). Running Python alongside would need a second
always-on service (paid or sleeping on free tiers) and two implementations of every indicator, with
the risk of the two drifting apart. Everything the system needs (indicators, t-tests, binomial tests,
Wilson intervals, Benjamini–Hochberg FDR, OLS, kNN) is implemented in `lib/quant/stats.ts` and unit-tested.

| Folder | What it does |
| --- | --- |
| `lib/data/` | Twelve Data, FRED, Yahoo, economic calendar, storage, bar aggregation |
| `lib/quant/` | indicators, statistics, pattern library (`setups.ts`), pattern discovery, S/R levels, macro relationships, event study, historical analogs |
| `lib/backtest/` | strategies, bar-by-bar simulator with costs, walk-forward optimiser |
| `lib/signals/` | signal construction & tiers, lifecycle tracking, position sizing, live-performance and deterioration checks |
| `lib/analyst/` | deterministic assessment and the optional LLM narrative, which may only restate computed facts |
| `lib/notify/` | settings, web push, email, gated dispatcher |
| `lib/jobs/` | `backfill`, `tick`, `research`, `assessment` |
| `app/` | dashboard pages and API routes · `proxy.ts` = authentication |

## 2. Data sources and their limits

| Data | Source | Cost | Limitations |
| --- | --- | --- | --- |
| XAU/USD spot, 1-min → daily | **Twelve Data** | free (8 credits/min, 800/day) | Spot FX has **no volume** (stored as unavailable). Free-plan freshness is whatever Twelve Data delivers; the UI shows the age of the last bar and flags data as *Delayed* or *Stale*. Tick uses ~310 credits/day. |
| Daily history before Twelve Data's coverage | Yahoo `GC=F` (COMEX futures) | free, unofficial | Only used if spot history starts after 2011; **ratio-adjusted** and labelled `yahoo:GC=F(adj)` everywhere it appears. Yahoo blocks Vercel, so it only runs from GitHub Actions. |
| Real yield, 10Y, breakevens, broad USD, fed funds, VIX, CPI, core PCE, unemployment, payrolls | **FRED** | free | Daily series lagged 1 day, monthly series lagged 35–60 days, so no statistic uses data before it was published. (Vintage-exact ALFRED data is not used.) |
| DXY (ICE) | Yahoo `DX-Y.NYB` | free | GitHub-Action runs only; the Fed broad dollar index (FRED) is the primary USD series. |
| Release calendar (CPI, NFP, PCE, GDP, FOMC) | FRED release dates + Fed's published FOMC schedule (incl. the revised 2027 schedule) | free | No consensus forecasts → the event study measures reaction **size/direction**, not surprise. |
| Headlines | GDELT | free | Context only — **not used in any statistic or signal**. |
| Central-bank purchases, ETF flows | — | — | **Not integrated**: no free API (WGC publishes spreadsheets). |

Nothing is ever simulated in production. If data is missing, the UI says so.

## 3. How evidence is judged (the important part)

* **No look-ahead.** Every indicator and pattern at bar *i* uses only bars ≤ *i*; entries happen at the
  **next bar's open**; macro data is lagged to publication. A unit test recomputes everything on truncated
  history and checks the results are identical.
* **Pattern discovery** (`lib/quant/patterns.ts`): 66 candidate setups (oscillators, MA crosses,
  breakouts/false breakouts, squeezes, S/R bounces, double tops/bottoms, gaps, month/weekday/turn-of-month,
  London-vs-Asia session, real-yield/USD/breakeven/VIX regimes) × several horizons on daily, 4h and 1h
  (≈450 tests per run).
  First 70% of history = in-sample: t-test on **non-overlapping** excess returns, then **Benjamini–Hochberg
  FDR at 10%** across all tests. Survivors must show the same sign and one-sided p ≤ 0.10 in the
  untouched last 30%. Labels: `validated`, `promising` (too few OOS events), `failed_oos`, `rejected`.
  On pure random-walk data the test suite confirms <5% are validated.
* **Strategies** (`lib/backtest/strategies.ts`): trend pullback, Donchian breakout, RSI(2) reversion,
  volatility-squeeze breakout, false-breakout fade, EMA cross (benchmark), macro tailwind, London breakout
  of the Asian range. ATR-based (volatility-adjusted) stops and targets.
* **Backtester**: one position at a time, costs on every fill (spread, slippage, commission), gaps fill at
  the worse price, **stop assumed first** if stop and target are hit in the same bar.
* **Walk-forward**: parameters chosen on a rolling training window (daily 5y, 4h ~2y, 1h ~1y, 15m ~4 months),
  traded blind on the next window, rolled forward, stitched together. **Only these out-of-sample trades**
  feed the statistics shown on signals. The Lab also shows the flattering in-sample optimum so you can see
  the overfitting gap.
* **Multiple testing**: ~25 strategy × timeframe combinations are tested, so some will look good by luck.
  * **Tier A**: ≥30 OOS trades, expectancy t-stat ≥ 3 (≈ Bonferroni p < 0.05), Wilson lower bound of the win rate above the cost-adjusted break-even win rate, PF > 1.2.
  * **Tier B**: t ≥ 2, win rate above break-even, PF > 1.1 → a *candidate*.
  * **Tier C**: informational only, never pushed by default.
  * On random-walk data, the test suite confirms no strategy reaches tier A.
* **Statistical vs. subjective**: each signal shows the OOS win rate with its 95% CI, the break-even win rate,
  n, expectancy and profit factor (*statistical*), and separately a **model confidence 0–100** whose five
  components are disclosed (*subjective*).
* **Analyst**: a deterministic engine builds the outlook from trend, momentum, validated patterns, historical
  analogs (themselves validated walk-forward), and macro context weighted by the *measured* relationship. Only
  validated components can push the score towards ±100. If `ANTHROPIC_API_KEY` is set, Claude rewrites the facts as a
  short note and is instructed to add nothing.
* **No silent changes**: every parameter change from re-optimisation creates a new strategy version with the
  old→new params as the reason (Lab → Version history), plus an alert. Strategies whose live results fall
  significantly below their OOS expectation (binomial test) are flagged *deteriorating* and downgraded to tier C.

## 4. Deploy (≈ 15 minutes, all free tiers)

The code lives on the **`aurum` branch** of `swing-signals`, so the existing Swing Signals app on `main` is untouched.

1. **Database (already done).** The Supabase project `aurum` (eu-west-1) exists and its tables are created, with row-level
   security on, so Supabase's public REST keys can't touch them. In Supabase → project `aurum` → **Connect** → copy the
   **Transaction pooler** URI (port 6543). If you don't know the database password: *Project Settings → Database → Reset
   database password*. Put the password into the URI → that is `DATABASE_URL`.
   *Why Supabase and not Neon?* Neon's free plan scales to zero after 5 minutes idle and caps compute at 100 CU-hours/month,
   so a 5-minute tick would exhaust it mid-month. Supabase's free plan only pauses projects inactive for a week.
2. **Keys**: Twelve Data (free) and FRED (free). `SESSION_SECRET`, `CRON_SECRET` and the push (VAPID) keys can be any
   long random values; `npm run vapid` generates push keys.
3. **Vercel**: *Add New → Project →* import `swing-signals` again as a **new project** named `aurum` → add the environment
   variables from `.env.example` → Deploy. Then *Settings → Git → Production Branch* = `aurum` → *Deployments → Redeploy*.
   `vercel.json` registers the nightly research cron (22:30 UTC); Vercel sends `CRON_SECRET` automatically.
4. **Load data**: open the app → sign in → **Settings → Data setup → Load history & run research**. Keep the tab open
   for about 10 minutes. It loads up to ~20 years of daily, 5 years of hourly, ~16 months of 15-minute, and recent 5-/1-minute
   bars in rate-limit-safe chunks, then runs every test. It is safe to re-run.
5. **5-minute tick**: on [cron-job.org](https://cron-job.org) (free) create a job every 5 minutes →
   URL `https://<your-app>.vercel.app/api/cron/tick` → *Advanced → Headers* → `Authorization: Bearer <CRON_SECRET>`.
6. **Alerts → Enable browser push**. On iPhone/iPad: Safari → Share → *Add to Home Screen*, open Aurum from the home
   screen, then enable push (iOS only allows web push for installed web apps). Email: `RESEND_API_KEY` + `ALERT_EMAIL_TO`
   (Resend's free plan can send to your own address without a domain), or `SMTP_URL` (e.g. a Gmail app password).

*Optional:* `.github/workflows/backfill-research.yml` does the same as step 4 on GitHub's servers (and can reach Yahoo for
DXY / pre-2011 futures history), but GitHub only lists manual workflows that exist on the default branch.

## 5. Running locally & tests

```bash
npm install
cp .env.example .env.local      # fill in
npm run db:migrate && npm run backfill && npm run research
npm run dev                     # http://localhost:3000
npm run tick                    # one tick by hand
npm test                        # unit tests: stats, indicators, no-look-ahead, noise rejection, tiers
npm run e2e                     # full pipeline on a throwaway embedded Postgres with SYNTHETIC mocked APIs
```

`npm run e2e` exists only to exercise the code paths without network access. Its random-walk data never
touches a real database, and the results it prints are not market results.

## 6. What is deliberately *not* done / known limitations

* Not investment advice; a research tool. Backtests assume your broker's fills resemble the cost model
  (edit spread/slippage/commission in Settings to match yours).
* Daily bars use Twelve Data's UTC-midnight boundaries (not the 17:00 New York close).
* Signals are evaluated on 1-minute bars (5-minute fallback); intrabar order is unknown, so the evaluation
  is pessimistic like the backtester.
* Head-and-shoulders and other subjective chart formations are not implemented; double tops/bottoms are.
* Position sizing is in USD; convert if your account is in EUR.
* Twelve Data's free plan caps intraday history depth per call (5,000 bars); the backfill pages backwards.
