import "./_env";
import { migrate, pool, logJob } from "../lib/db";
import { backfill } from "../lib/jobs/backfill";
await migrate();
await logJob("backfill", () => backfill(console.log).then(() => "ok"));
await pool().end();
