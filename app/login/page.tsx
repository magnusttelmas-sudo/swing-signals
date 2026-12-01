export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; e?: string }> }) {
  const sp = await searchParams;
  return (
    <div style={{ display: "grid", placeItems: "center", minHeight: "70vh" }}>
      <form method="post" action="/api/auth" className="panel" style={{ width: 320 }}>
        <div className="panel-h"><h2>Aurum · sign in</h2></div>
        <div className="panel-b stack">
          <input type="hidden" name="next" value={sp.next ?? "/"} />
          <div className="field"><label>Password</label><input className="input" type="password" name="password" autoFocus autoComplete="current-password" /></div>
          {sp.e && <div className="note bad">Wrong password.</div>}
          <button className="btn primary" type="submit">Enter terminal</button>
        </div>
      </form>
    </div>
  );
}
