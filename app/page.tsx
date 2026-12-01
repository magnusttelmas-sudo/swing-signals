import Link from "next/link";
import Chart from "@/components/Chart";
import { snapshot, latestAssessment, activeSignals, recentAlerts } from "@/lib/queries";
import { f2, pct, sgn, cls, utc, until, ago, sname } from "@/lib/format";
import { getAnalytics } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Terminal() {
  const [snap, as, sigs, alerts, evA] = await Promise.all([snapshot(), latestAssessment(), activeSignals(), recentAlerts(8), getAnalytics<any>("events").catch(() => null)]);
  const a = as?.payload;
  const evStats: any[] = evA?.value?.stats ?? [];
  if (!a && !snap?.price) return <Onboarding />;
  return (
    <div className="stack">
      <div className="page-h"><h1>Terminal</h1><p>Updated {ago(snap?.updatedAt)} · assessment {ago(as?.created_at)}</p></div>

      {/* --- verdicts */}
      <div className="grid g3">
        {(a?.verdicts ?? []).map((v: any) => {
          const s = sigs.find((x: any) => v.signalIds?.includes(x.id));
          return (
            <div key={v.horizon} className={`panel verdict ${v.action === "BUY" ? "buy" : v.action === "SELL" ? "sell" : "none"}`}>
              <div className="row between"><span className="muted" style={{ textTransform: "uppercase", letterSpacing: ".08em", fontSize: 11 }}>{v.label}</span>{s && <span className={`tier ${s.tier}`}>{s.tier}</span>}</div>
              <div className="act">{v.action === "SELL" ? "SHORT" : v.action}</div>
              <div className="dim">{v.reason}</div>
              {s && (
                <div className="kv" style={{ marginTop: 4 }}>
                  <dt>Entry zone</dt><dd>{f2(s.entry_low)} – {f2(s.entry_high)}</dd>
                  <dt>Stop / Target</dt><dd><span className="down">{f2(s.stop)}</span> / <span className="up">{f2(s.target)}</span></dd>
                  <dt>OOS win rate</dt><dd>{pct(s.stats.winRate, 0)} <span className="muted">n={s.stats.n}</span></dd>
                </div>
              )}
              {s && <Link className="btn sm" href={`/signals#s${s.id}`} style={{ alignSelf: "flex-start" }}>Details →</Link>}
            </div>
          );
        })}
      </div>

      {/* --- market overview */}
      <div className="grid g4">
        <div className="panel panel-b">
          <div className="stat"><span className="l">XAU/USD</span><span className="price-xl">{f2(snap?.price ?? a?.price)}</span></div>
          <div className="row" style={{ marginTop: 4 }}>
            <span className={`num ${cls(snap?.changePct)}`}>{sgn(snap?.changePct)}%</span>
            <span className="muted num">vs prev close {f2(snap?.prevClose)}</span>
          </div>
        </div>
        <div className="panel panel-b">
          <div className="stat"><span className="l">Trend (D · 4H · 1H)</span>
            <div className="row" style={{ marginTop: 6 }}>{(["daily", "h4", "h1"] as const).map((k) => <TrendChip key={k} v={a?.trend?.[k]} label={k === "daily" ? "D" : k === "h4" ? "4H" : "1H"} />)}</div>
          </div>
        </div>
        <div className="panel panel-b">
          <div className="stat"><span className="l">Volatility (daily ATR14)</span><span className="v">${f2(a?.volatility?.atrDaily)} <span className="muted">· {f2(a?.volatility?.atrPct)}%</span></span></div>
          <div className="row" style={{ marginTop: 6 }}><span className={`chip ${a?.volatility?.label === "high" ? "warn" : ""}`}>{a?.volatility?.label ?? "—"}</span><span className="muted">{pct(a?.volatility?.rank, 0)} percentile (1y)</span></div>
        </div>
        <div className="panel panel-b">
          <div className="stat"><span className="l">Analyst outlook</span>
            <span className={`v ${a?.bias === "bullish" ? "up" : a?.bias === "bearish" ? "down" : ""}`} style={{ textTransform: "capitalize" }}>{a?.bias ?? "—"} <span className="muted">{a ? `(${a.score > 0 ? "+" : ""}${a.score})` : ""}</span></span>
          </div>
          <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Evidence score, not a probability</div>
        </div>
      </div>

      <div className="grid g-main">
        <div className="stack">
          <div className="panel"><div className="panel-h"><h2>XAU/USD</h2><Link href="/chart" className="muted">Full chart →</Link></div><div className="panel-b"><Chart initialTf="1h" compact height={300} /></div></div>
          <div className="panel">
            <div className="panel-h"><h2>Analyst note</h2><span className="chip">{as?.narrative_source === "llm" ? "written by Claude from the facts" : "rule-based"}</span></div>
            <div className="panel-b stack">
              <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{as?.narrative ?? "No assessment yet — run the research job."}</p>
              {(a?.warnings ?? []).map((w: string, i: number) => <div key={i} className="note warn">{w}</div>)}
              <Link href="/analyst" className="btn sm" style={{ alignSelf: "flex-start" }}>Full assessment →</Link>
            </div>
          </div>
        </div>
        <div className="stack">
          <div className="panel">
            <div className="panel-h"><h2>Key levels (daily)</h2></div>
            <div className="panel-b">
              <div className="levels-ladder">
                {[...(a?.levels?.daily?.resistances ?? [])].reverse().map((l: any, i: number) => <Fragment3 key={`r${i}`} c="down" n={`R${(a.levels.daily.resistances.length - i)}`} p={l.price} t={l.touches} />)}
                <span className="gold">▶</span><span className="gold">{f2(snap?.price ?? a?.price)}</span><span className="muted">now</span>
                {(a?.levels?.daily?.supports ?? []).map((l: any, i: number) => <Fragment3 key={`s${i}`} c="up" n={`S${i + 1}`} p={l.price} t={l.touches} />)}
              </div>
            </div>
          </div>
          <div className="panel">
            <div className="panel-h"><h2>Upcoming catalysts</h2><Link href="/macro" className="muted">Event study →</Link></div>
            <div className="panel-b">
              <ul className="clean">
                {(snap?.nextEvents ?? a?.catalysts ?? []).slice(0, 5).map((e: any, i: number) => {
                  const st = evStats.find((s) => s.kind === e.kind);
                  return (
                    <li key={i} className="row between">
                      <span>{e.title}<br /><span className="muted mono">{utc(e.ts)} UTC · {until(e.ts)}</span></span>
                      {st && <span className="chip" title="Average absolute daily move on these days">±{f2(st.dailyAbsMovePct)}% · {f2(st.dailyRatio, 1)}×</span>}
                    </li>
                  );
                })}
                {!(snap?.nextEvents ?? []).length && <li className="muted">No calendar loaded yet.</li>}
              </ul>
            </div>
          </div>
          <div className="panel">
            <div className="panel-h"><h2>Active signals</h2><Link href="/signals" className="muted">All →</Link></div>
            <div className="panel-b tight">
              {sigs.length ? (
                <table className="t"><tbody>
                  {sigs.slice(0, 6).map((s: any) => (
                    <tr key={s.id}><td><span className={`tier ${s.tier}`}>{s.tier}</span></td><td className={s.side === "long" ? "up" : "down"}>{s.side === "long" ? "BUY" : "SHORT"} #{s.id}</td><td>{sname(s.strategy)}</td><td className="muted">{s.timeframe}</td><td className="r">{f2(s.price)}</td><td className="muted">{s.status}</td></tr>
                  ))}
                </tbody></table>
              ) : <div className="empty">No active signals. Standing aside is a position.</div>}
            </div>
          </div>
          <div className="panel">
            <div className="panel-h"><h2>Latest alerts</h2><Link href="/alerts" className="muted">Alerts centre →</Link></div>
            <div className="panel-b"><ul className="clean">
              {alerts.filter((x: any) => x.severity !== "low").slice(0, 5).map((x: any) => <li key={x.id}><div>{x.title}</div><div className="muted mono" style={{ fontSize: 11 }}>{ago(x.created_at)}</div></li>)}
              {!alerts.filter((x: any) => x.severity !== "low").length && <li className="muted">Nothing noteworthy.</li>}
            </ul></div>
          </div>
        </div>
      </div>
    </div>
  );
}

function TrendChip({ v, label }: { v?: string; label: string }) {
  return <span className={`chip ${v === "up" ? "up" : v === "down" ? "down" : ""}`}>{label} {v === "up" ? "▲ up" : v === "down" ? "▼ down" : "◆ range"}</span>;
}
function Fragment3({ c, n, p, t }: { c: string; n: string; p: number; t: number }) {
  return (<><span className={c}>{n}</span><span>{f2(p)}</span><span className="muted">{t} touches</span></>);
}
function Onboarding() {
  return (
    <div className="panel" style={{ maxWidth: 720 }}>
      <div className="panel-h"><h2>Welcome to Aurum</h2></div>
      <div className="panel-b stack">
        <p style={{ margin: 0 }}>No market data has been loaded yet. Nothing on this terminal is ever simulated or estimated — it fills up once the data jobs have run:</p>
        <ol className="facts">
          <li>Set <span className="mono">TWELVEDATA_API_KEY</span> and <span className="mono">FRED_API_KEY</span> (both free).</li>
          <li>Open <b>Settings → Data setup</b> and press <i>Load history &amp; run research</i> (~10 minutes: ~20 years daily, 5 years hourly, then every test).</li>
          <li>Point a 5-minute cron at <span className="mono">/api/cron/tick</span> for live prices, signals and alerts.</li>
        </ol>
        <Link href="/settings" className="btn primary" style={{ alignSelf: "flex-start" }}>Open data status →</Link>
      </div>
    </div>
  );
}
