// LOCAL END-TO-END TEST HARNESS — NOT PART OF PRODUCTION.
// Spins up a throwaway embedded Postgres and replaces every external API with a SYNTHETIC random-walk
// mock, so the full pipeline (backfill → research → tick → alerts) can be exercised without network.
// Nothing produced here is real market data; the database lives in /tmp and is never deployed.
//   npx tsx scripts/e2e-local.ts setup   # create DB, run pipeline
//   npx tsx scripts/e2e-local.ts serve   # keep DB running for `next dev` (DATABASE_URL printed)
import EmbeddedPostgres from "embedded-postgres";
import { existsSync } from "node:fs";
import { rng } from "../lib/quant/stats";

const DIR = "/tmp/aurum-e2e-pg", PORT = 54329;
const DB_URL = `postgres://postgres:pw@localhost:${PORT}/aurum`;
const mode = process.argv[2] ?? "setup";

const pg = new EmbeddedPostgres({ databaseDir: DIR, user: "postgres", password: "pw", port: PORT, persistent: true, onLog: () => {} });
const fresh = !existsSync(DIR);
if (fresh) await pg.initialise();
await pg.start();
if (fresh) await pg.createDatabase("aurum");
process.env.DATABASE_URL = DB_URL;
console.log(`DATABASE_URL=${DB_URL}`);

if (mode === "serve") {
  console.log("embedded Postgres running — Ctrl+C to stop");
  process.on("SIGINT", async () => { await pg.stop(); process.exit(0); });
  setInterval(() => {}, 1 << 30);
} else {
  process.env.TWELVEDATA_API_KEY = "mock"; process.env.FRED_API_KEY = "mock"; process.env.TD_RATE_PER_MIN = "100000";
  installMocks();
  const { migrate, pool, logJob } = await import("../lib/db");
  const { backfill } = await import("../lib/jobs/backfill");
  const { research } = await import("../lib/jobs/research");
  const { tick } = await import("../lib/jobs/tick");
  const { q } = await import("../lib/db");
  await migrate();
  let t = Date.now();
  await logJob("backfill", () => backfill(console.log).then(() => "ok"));
  console.log(`backfill ${((Date.now() - t) / 1000).toFixed(1)}s`); t = Date.now();
  const s = await logJob("research", () => research(console.log));
  console.log(`research ${((Date.now() - t) / 1000).toFixed(1)}s`, JSON.stringify(s.patterns));
  t = Date.now();
  console.log("tick 1", await logJob("tick", () => tick(console.log)));
  console.log("tick 2", await logJob("tick", () => tick(console.log)));
  console.log(`ticks ${((Date.now() - t) / 1000).toFixed(1)}s`);
  for (const [name, sql] of [
    ["bars", "SELECT tf, count(*)::int n, min(ts)::date first, max(ts) last FROM bars GROUP BY tf ORDER BY tf"],
    ["versions", "SELECT strategy, timeframe, (oos_metrics->>'trades')::int trades, round((oos_metrics->>'expectancyR')::numeric,3) exp_r FROM strategy_versions WHERE active ORDER BY 1,2"],
    ["signals", "SELECT id, strategy, timeframe, side, tier, status, round(price::numeric,2) price FROM signals ORDER BY id DESC LIMIT 10"],
    ["alerts", "SELECT kind, severity, title, delivered FROM alerts ORDER BY id DESC LIMIT 10"],
    ["assessments", "SELECT id, bias, narrative_source, left(narrative,160) FROM assessments ORDER BY id DESC LIMIT 2"],
    ["events", "SELECT kind, count(*)::int FROM events GROUP BY kind"],
  ] as const) { console.log(`\n== ${name}`); console.table(await q(sql)); }
  await pool().end();
  await pg.stop();
}

// ---------------------------------------------------------------- synthetic mocks (test only)
function installMocks() {
  const r = rng(2026);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  // one continuous 1-minute-resolution path would be too large; build an hourly path for 6y and
  // a 1-minute path for the last 10 days that continues from it.
  const H = 36e5, now = Date.now();
  const startH = Math.floor((now - 6 * 365 * 864e5) / H) * H;
  const hourly: any[] = [];
  let p = 1800;
  const isOpen = (t: number) => { const d = new Date(t), wd = d.getUTCDay(), h = d.getUTCHours(); return !(wd === 6 || (wd === 0 && h < 22) || (wd === 5 && h >= 21) || h === 21); };
  for (let t = startH; t < now - 10 * 864e5; t += H) {
    if (!isOpen(t)) continue;
    const o = p, c = o * Math.exp(0.00002 + 0.0022 * gauss());
    hourly.push({ t, o, h: Math.max(o, c) * (1 + Math.abs(0.0008 * gauss())), l: Math.min(o, c) * (1 - Math.abs(0.0008 * gauss())), c });
    p = c;
  }
  const minute: any[] = [];
  for (let t = Math.floor((now - 10 * 864e5) / 6e4) * 6e4; t < now - 6e4; t += 6e4) {
    if (!isOpen(t)) continue;
    const o = p, c = o * Math.exp(0.0003 * gauss());
    minute.push({ t, o, h: Math.max(o, c) + Math.abs(0.15 * gauss()), l: Math.min(o, c) - Math.abs(0.15 * gauss()), c });
    p = c;
  }
  const agg = (src: any[], ms: number, dayAlign = false) => {
    const out: any[] = []; let cur: any = null;
    for (const b of src) {
      const k = dayAlign ? Math.floor(b.t / 864e5) * 864e5 : Math.floor(b.t / ms) * ms;
      if (!cur || cur.t !== k) { if (cur) out.push(cur); cur = { ...b, t: k }; } else { cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; }
    }
    if (cur) out.push(cur); return out;
  };
  const allHourly = [...hourly, ...agg(minute, H)];
  const series: Record<string, any[]> = {
    "1min": minute, "5min": agg(minute, 3e5), "15min": [...agg(hourly.slice(-24 * 400), H / 4), ...agg(minute, 9e5)], "1h": allHourly,
    "1day": agg(allHourly, 864e5, true),
  };
  // daily history before the hourly path (2008→) so daily research has ~18y
  const firstD = series["1day"][0];
  const pre: any[] = []; let q2 = firstD.o;
  for (let t = firstD.t - 864e5; t > Date.UTC(2008, 0, 1); t -= 864e5) {
    const wd = new Date(t).getUTCDay(); if (wd === 6) continue;
    const c = q2, o = c / Math.exp(0.0002 + 0.011 * gauss());
    pre.unshift({ t, o, h: Math.max(o, c) * (1 + Math.abs(0.004 * gauss())), l: Math.min(o, c) * (1 - Math.abs(0.004 * gauss())), c }); q2 = o;
  }
  series["1day"] = [...pre, ...series["1day"]];
  const fmt = (t: number, daily: boolean) => daily ? new Date(t).toISOString().slice(0, 10) : new Date(t).toISOString().slice(0, 19).replace("T", " ");
  const macroDaily = (base: number, vol: number) => {
    const out: any[] = []; let v = base;
    for (let t = Date.UTC(2004, 0, 1); t < now - 864e5; t += 864e5) { const wd = new Date(t).getUTCDay(); if (wd === 0 || wd === 6) continue; v += vol * gauss(); out.push({ date: new Date(t).toISOString().slice(0, 10), value: v.toFixed(3) }); }
    return out;
  };
  const fred: Record<string, any[]> = { DFII10: macroDaily(1, 0.04), DGS10: macroDaily(3, 0.05), T10YIE: macroDaily(2.2, 0.02), DTWEXBGS: macroDaily(110, 0.3), DFF: macroDaily(2, 0.01), VIXCLS: macroDaily(18, 0.8) };
  const monthly = (base: number, g: number) => { const out: any[] = []; let v = base; for (let y = 2004; y <= 2026; y++) for (let m = 1; m <= 12; m++) { v *= 1 + g + 0.001 * gauss(); out.push({ date: `${y}-${String(m).padStart(2, "0")}-01`, value: v.toFixed(2) }); } return out; };
  Object.assign(fred, { CPIAUCSL: monthly(190, 0.002), PCEPILFE: monthly(90, 0.0017), UNRATE: monthly(5, 0), PAYEMS: monthly(130000, 0.001) });
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(String(input));
    const json = (o: unknown) => new Response(JSON.stringify(o), { status: 200, headers: { "content-type": "application/json" } });
    if (u.host === "api.twelvedata.com") {
      const iv = u.searchParams.get("interval")!, n = Number(u.searchParams.get("outputsize") ?? 30);
      const end = u.searchParams.get("end_date"), start = u.searchParams.get("start_date");
      let s = series[iv] ?? [];
      if (end) s = s.filter((b) => b.t <= Date.parse(end.replace(" ", "T") + "Z"));
      if (start) s = s.filter((b) => b.t >= Date.parse(start.replace(" ", "T") + "Z"));
      s = s.slice(-n);
      if (!s.length) return json({ status: "error", code: 400, message: "No data is available on the specified dates." });
      return json({ status: "ok", values: s.map((b) => ({ datetime: fmt(b.t, iv === "1day"), open: b.o, high: b.h, low: b.l, close: b.c })) });
    }
    if (u.host === "api.stlouisfed.org") {
      if (u.pathname.endsWith("/release/dates")) {
        const id = Number(u.searchParams.get("release_id")), out: any[] = [];
        for (let y = 2008; y <= 2027; y++) for (let m = 0; m < 12; m++) {
          if (id === 101 && ![0, 2, 4, 5, 6, 8, 10, 11].includes(m)) continue;
          const day = id === 50 ? 5 : id === 10 ? 12 : id === 101 ? 17 : 27;
          const d = new Date(Date.UTC(y, m, day)); while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
          out.push({ release_id: id, date: d.toISOString().slice(0, 10) });
        }
        return json({ release_dates: out });
      }
      return json({ observations: fred[u.searchParams.get("series_id")!] ?? [] });
    }
    if (u.host === "query1.finance.yahoo.com") {
      const d = series["1day"].slice(0, 400);
      return json({ chart: { result: [{ timestamp: d.map((b) => b.t / 1000), indicators: { quote: [{ open: d.map((b) => b.o * 0.98), high: d.map((b) => b.h * 0.98), low: d.map((b) => b.l * 0.98), close: d.map((b) => b.c * 0.98), volume: d.map(() => 1000) }] } }] } });
    }
    if (u.host === "api.gdeltproject.org") return json({ articles: [] });
    return real(input, init);
  }) as typeof fetch;
}
