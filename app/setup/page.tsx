import { redirect } from "next/navigation";
import { passwordConfigured } from "@/lib/secrets";
export const dynamic = "force-dynamic";
export default async function Setup({ searchParams }: { searchParams: Promise<{ e?: string }> }) {
  if (await passwordConfigured().catch(() => false)) redirect("/login");
  const { e } = await searchParams;
  return (
    <div style={{ display: "grid", placeItems: "center", minHeight: "70vh" }}>
      <form method="post" action="/api/setup" className="panel" style={{ width: 340 }}>
        <div className="panel-h"><h2>Aurum · first-time setup</h2></div>
        <div className="panel-b stack">
          <div className="field"><label>Setup code</label><input className="input mono" name="code" autoComplete="off" /></div>
          <div className="field"><label>Choose a password (min. 10 characters)</label><input className="input" type="password" name="password" autoComplete="new-password" /></div>
          <div className="field"><label>Repeat password</label><input className="input" type="password" name="password2" autoComplete="new-password" /></div>
          {e && <div className="note bad">{e === "code" ? "Wrong setup code." : e === "match" ? "Passwords don't match." : "Password too short."}</div>}
          <button className="btn primary" type="submit">Create password</button>
        </div>
      </form>
    </div>
  );
}
