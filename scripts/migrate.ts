import "./_env";
import { migrate, pool } from "../lib/db";
await migrate();
console.log("schema up to date");
await pool().end();
