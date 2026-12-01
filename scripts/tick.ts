import "./_env";
import { migrate, pool, logJob } from "../lib/db";
import { tick } from "../lib/jobs/tick";
await migrate();
console.log(await logJob("tick", () => tick(console.log)));
await pool().end();
