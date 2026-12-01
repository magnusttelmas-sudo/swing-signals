import "./_env";
import { migrate, pool, logJob } from "../lib/db";
import { research } from "../lib/jobs/research";
import { firstBarTs } from "../lib/data/store";
import { backfill } from "../lib/jobs/backfill";
await migrate();
if (!(await firstBarTs("1day"))) { console.log("No history yet → running backfill first"); await logJob("backfill", () => backfill(console.log).then(() => "ok")); }
const s = await logJob("research", () => research(console.log));
console.log(JSON.stringify({ patterns: s.patterns, versionChanges: s.versionChanges, notes: s.notes }, null, 2));
await pool().end();
