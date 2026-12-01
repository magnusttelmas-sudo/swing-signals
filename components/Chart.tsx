"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createChart, CandlestickSeries, LineSeries, HistogramSeries, createSeriesMarkers, LineStyle,
  type IChartApi, type ISeriesApi, type UTCTimestamp, type SeriesMarker, type Time, type IPriceLine,
} from "lightweight-charts";
import { sma, ema, bollinger, rsi, macd } from "@/lib/quant/indicators";

type Bar = { t: number; o: number; h: number; l: number; c: number; src?: string };
type Lvl = { price: number; type: string; touches: number };
type Trade = { id: number; strategy: string; side: string; entry_ts: number; exit_ts: number; entry: number; exit: number; stop: number; target: number; r: number; outcome: string; kind: "backtest" | "live"; tier?: string; status?: string; src_tf?: string; horizon?: string; entry_low?: number; entry_high?: number; hold_until?: number; why?: string };
type Payload = { bars: Bar[]; levels: { supports: Lvl[]; resistances: Lvl[] }; trades: Trade[]; checks?: number[]; sources: string[]; plan?: any };

const TFS = ["1min", "5min", "15min", "1h", "4h", "1day", "1week"];
const C = { up: "#0a9b6a", down: "#e0484d", gold: "#b07d2b", grid: "#f1f1f4", text: "#86868b", blue: "#2f6fec", violet: "#8b5cf6" };
const ts = (ms: number) => Math.floor(ms / 1000) as UTCTimestamp;
const HOLD: Record<string, string> = { intraday: "Intraday trade — usually minutes to hours", short: "Short-term trade — usually 1–3 days", swing: "Swing trade — usually 1–4 weeks" };
const TF_MS: Record<string, number> = { "1min": 6e4, "5min": 3e5, "15min": 9e5, "1h": 36e5, "4h": 144e5, "1day": 864e5 };
const when = (ms?: number) => (ms && Number.isFinite(ms) ? new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");
const tfl = (x?: string) => (x ?? "").replace("min", "m").replace("1day", "1D").replace("1week", "1W");

export default function Chart({ initialTf = "1h", compact = false, height = 520 }: { initialTf?: string; compact?: boolean; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const candles = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const focusLines = useRef<IPriceLine[]>([]);
  const [tf, setTf] = useState(initialTf);
  const [data, setData] = useState<Payload | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ov, setOv] = useState({ sma: true, bb: false, ema: false, levels: true, trades: false, live: true, past: false, wait: true, rsi: !compact, macd: false });
  const [sel, setSel] = useState<Trade | null>(null);
  const [live, setLive] = useState<{ price: number; src: string; stale?: boolean } | null>(null);
  const lastBar = useRef<{ t: number; o: number; h: number; l: number; c: number } | null>(null);

  // live candles: poll a spot quote every 5s and grow the current candle (or start the next one)
  useEffect(() => {
    let dead = false;
    const tick = async () => {
      if (document.hidden) return;
      const j = await fetch("/api/live", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (dead || !j?.price) return;
      setLive(j);
      const cs = candles.current, b = lastBar.current, ms = TF_MS[tf];
      if (!cs || !b || j.stale) return;
      const now = Date.now();
      if (ms && now >= b.t + ms) lastBar.current = { t: Math.floor(now / ms) * ms, o: b.c, h: Math.max(b.c, j.price), l: Math.min(b.c, j.price), c: j.price };
      else lastBar.current = { ...b, h: Math.max(b.h, j.price), l: Math.min(b.l, j.price), c: j.price };
      const n = lastBar.current;
      cs.update({ time: ts(n.t), open: n.o, high: n.h, low: n.l, close: n.c });
    };
    const id = setInterval(tick, 5000);
    tick();
    return () => { dead = true; clearInterval(id); };
  }, [tf]);

  useEffect(() => {
    let dead = false;
    setErr(null);
    fetch(`/api/bars?tf=${tf}&limit=${compact ? 300 : 1500}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.statusText)))
      .then((j) => !dead && setData(j))
      .catch((e) => !dead && setErr(String(e)));
    return () => { dead = true; };
  }, [tf, compact]);

  const ind = useMemo(() => {
    if (!data?.bars.length) return null;
    const c = data.bars.map((b) => b.c);
    return { s50: sma(c, 50), s200: sma(c, 200), e20: ema(c, 20), bb: bollinger(c, 20, 2), r: rsi(c, 14), m: macd(c) };
  }, [data]);

  useEffect(() => {
    if (!box.current || !data || !ind) return;
    chart.current?.remove();
    const ch = createChart(box.current, {
      autoSize: true,
      layout: { background: { color: "transparent" }, textColor: C.text, fontFamily: "-apple-system, BlinkMacSystemFont, Inter, Segoe UI, sans-serif", fontSize: 11, attributionLogo: true, panes: { separatorColor: "#e8e8ed" } },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: "#e8e8ed" },
      timeScale: { borderColor: "#e8e8ed", timeVisible: !["1day", "1week"].includes(tf), secondsVisible: false, rightOffset: 6 },
      crosshair: { mode: 0 },
    });
    chart.current = ch;
    const cs = ch.addSeries(CandlestickSeries, { upColor: C.up, downColor: C.down, borderVisible: false, wickUpColor: C.up, wickDownColor: C.down, priceLineColor: C.gold });
    candles.current = cs;
    cs.setData(data.bars.map((b) => ({ time: ts(b.t), open: b.o, high: b.h, low: b.l, close: b.c })));
    lastBar.current = data.bars.length ? { ...data.bars[data.bars.length - 1] } : null;
    const line = (vals: Float64Array, color: string, pane = 0, width: 1 | 2 = 1, style: LineStyle = LineStyle.Solid) => {
      const s = ch.addSeries(LineSeries, { color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }, pane);
      s.setData(data.bars.map((b, i) => (Number.isFinite(vals[i]) ? { time: ts(b.t), value: vals[i] } : { time: ts(b.t) })));
      return s;
    };
    if (ov.sma) { line(ind.s50, C.blue); line(ind.s200, C.violet, 0, 2); }
    if (ov.ema) line(ind.e20, C.gold);
    if (ov.bb) { line(ind.bb.upper, "#c7c7cc", 0, 1, LineStyle.Dashed); line(ind.bb.lower, "#c7c7cc", 0, 1, LineStyle.Dashed); line(ind.bb.mid, "#d1d1d6"); }
    let pane = 1;
    if (ov.rsi) {
      const r = line(ind.r, C.gold, pane);
      r.createPriceLine({ price: 70, color: "#d1d1d6", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: "" });
      r.createPriceLine({ price: 30, color: "#d1d1d6", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: "" });
      pane++;
    }
    if (ov.macd) {
      const h = ch.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false }, pane);
      h.setData(data.bars.map((b, i) => (Number.isFinite(ind.m.hist[i]) ? { time: ts(b.t), value: ind.m.hist[i], color: ind.m.hist[i] >= 0 ? "rgba(10,155,106,.5)" : "rgba(224,72,77,.5)" } : { time: ts(b.t) })));
      line(ind.m.line, C.blue, pane); line(ind.m.signal, C.gold, pane);
      pane++;
    }
    const panes = ch.panes();
    for (let k = 1; k < panes.length; k++) panes[k].setHeight(compact ? 60 : 110);
    if (ov.levels) {
      for (const l of [...data.levels.supports, ...data.levels.resistances])
        cs.createPriceLine({ price: l.price, color: l.type === "support" ? "rgba(10,155,106,.55)" : "rgba(224,72,77,.55)", lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: !compact, title: compact ? "" : `${l.type === "support" ? "S" : "R"}×${l.touches}` });
    }
    const first = data.bars[0]?.t ?? 0;
    const mk: SeriesMarker<Time>[] = [];
    // snap a timestamp to the chart bar that contains it (signals from other timeframes land on the right candle)
    const bt = data.bars.map((b) => b.t);
    const snap = (ms: number) => { let lo = 0, hi = bt.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bt[m] <= ms) { r = m; lo = m + 1; } else hi = m - 1; } return r < 0 ? ms : bt[r]; };
    const last = bt[bt.length - 1] ?? 0;
    const sigBars = new Set<number>();
    const liveGroups = new Map<string, Trade[]>();
    const tapTargets = new Map<number, Trade>(); // candle time → trade, for tap-to-inspect
    for (const t of data.trades) {
      if (t.entry_ts < first || (t.kind === "live" && t.entry_ts > last + 36e5 * 24 * 7)) continue;
      if (t.kind === "live") t.entry_ts = snap(t.entry_ts);
      if (t.kind === "backtest" && !ov.trades) continue;
      if (t.kind === "live" && !ov.live) continue;
      if (t.kind === "live" && !ov.past && !["open", "pending"].includes(t.status ?? "")) continue;
      const long = t.side === "long";
      if (t.kind === "live") {
        // several strategies agreeing on the same candle = one marker, not a stack of labels
        const k = `${t.entry_ts}|${t.side}`;
        liveGroups.set(k, [...(liveGroups.get(k) ?? []), t]);
        sigBars.add(t.entry_ts);
        tapTargets.set(t.entry_ts, t);
        // a trade that was actually entered and has ended gets its own CLOSE #n marker
        if (["won", "lost", "expired", "reversed"].includes(t.status ?? "") && Number.isFinite(t.exit_ts) && t.exit_ts >= first) {
          const x = snap(t.exit_ts);
          sigBars.add(x);
          tapTargets.set(x, t);
          mk.push({ time: ts(x), position: long ? "aboveBar" : "belowBar", shape: "square", color: t.r > 0 ? C.up : C.down, text: compact ? "" : `CLOSE #${t.id} ${t.r > 0 ? "+" : ""}${t.r.toFixed(1)}R` });
        }
        continue;
      }
      mk.push({ time: ts(t.entry_ts), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", color: long ? C.up : C.down, text: "" });
      if (t.kind === "backtest" && Number.isFinite(t.exit_ts)) mk.push({ time: ts(t.exit_ts), position: long ? "aboveBar" : "belowBar", shape: "square", size: 0.5, color: t.r > 0 ? C.up : C.down, text: compact ? "" : `${t.r > 0 ? "+" : ""}${t.r.toFixed(1)}R` });
    }
    // merge same-direction signals within 6 candles of each other into one marker so labels never stack
    const bi = new Map(bt.map((t, i) => [t, i]));
    const merged: Trade[][] = [];
    for (const g of [...liveGroups.values()].sort((a, b) => a[0].entry_ts - b[0].entry_ts)) {
      const prev = merged[merged.length - 1];
      const near = prev && prev[0].side === g[0].side && Math.abs((bi.get(g[0].entry_ts) ?? 0) - (bi.get(prev[prev.length - 1].entry_ts) ?? 0)) <= 6;
      if (near) prev.push(...g); else merged.push([...g]);
    }
    for (const g of merged) {
      const long = g[0].side === "long";
      mk.push({ time: ts(g[0].entry_ts), position: long ? "belowBar" : "aboveBar", shape: long ? "arrowUp" : "arrowDown", color: long ? C.up : C.down, text: compact ? "" : g.map((x) => `${long ? "BUY" : "SHORT"} #${x.id} · ${tfl(x.src_tf)}`).join(" / ") });
    }
    if (ov.wait && data.checks?.length) {
      // one grey dot per recent candle where the bot checked and had nothing to do
      const done = new Set<number>();
      for (const c of data.checks.slice(-400)) { const b = snap(c); if (b >= first && !sigBars.has(b)) done.add(b); }
      const wb = [...done].sort((a, b) => a - b).slice(-40);
      wb.forEach((b, i) => mk.push({ time: ts(b), position: "inBar", shape: "circle", size: 0.4, color: "#b4b4bb", text: i === wb.length - 1 && !compact ? "WAIT" : "" }));
    }
    if (ov.live) for (const t of data.trades) {
      if (t.kind !== "live" || !["open", "pending"].includes(t.status ?? "")) continue;
      const side = t.side === "long" ? "BUY" : "SHORT";
      cs.createPriceLine({ price: t.target, color: C.up, lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: `CLOSE #${t.id} here (profit)` });
      cs.createPriceLine({ price: t.stop, color: C.down, lineWidth: 2, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: `CLOSE #${t.id} here (stop)` });
      cs.createPriceLine({ price: t.entry, color: C.gold, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: !compact, title: `${side} #${t.id} entry` });
    }
    ch.subscribeClick((p) => { const hit = p.time != null ? tapTargets.get((p.time as number) * 1000) : undefined; if (hit) setSel(hit); });
    mk.sort((a, b) => (a.time as number) - (b.time as number));
    createSeriesMarkers(cs, mk);
    // smart zoom: fixed candle width, so any screen opens on the latest candles at a readable size
    ch.timeScale().applyOptions({ barSpacing: compact ? 7 : 10 });
    ch.timeScale().scrollToRealTime();
    return () => { ch.remove(); chart.current = null; };
  }, [data, ind, ov, compact, tf]);

  function focus(t: Trade) {
    setSel(t);
    const ch = chart.current, cs = candles.current;
    if (!ch || !cs) return;
    focusLines.current.forEach((l) => cs.removePriceLine(l));
    focusLines.current = [
      cs.createPriceLine({ price: t.entry, color: C.gold, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "entry" }),
      cs.createPriceLine({ price: t.stop, color: C.down, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "stop" }),
      cs.createPriceLine({ price: t.target, color: C.up, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "target" }),
    ];
    const span = Math.max(t.exit_ts - t.entry_ts, 36e5 * 4) * 3;
    ch.timeScale().setVisibleRange({ from: ts(t.entry_ts - span), to: ts((Number.isFinite(t.exit_ts) ? t.exit_ts : Date.now()) + span) });
  }

  const tog = (k: keyof typeof ov) => setOv((o) => ({ ...o, [k]: !o[k] }));
  const visTrades = (data?.trades ?? []).filter((t) => t.entry_ts >= (data?.bars[0]?.t ?? 0)).slice(-60).reverse();
  const synthetic = data?.sources.some((s) => s?.startsWith("yahoo"));

  return (
    <div className="stack">
      <div className="row between">
        <div className="seg">{TFS.map((x) => <button key={x} className={tf === x ? "on" : ""} onClick={() => setTf(x)}>{x.replace("min", "m").replace("1day", "1D").replace("1week", "1W")}</button>)}</div>
        {!compact && (
          <div className="row" style={{ gap: 12 }}>
            {([["sma", "SMA 50/200"], ["ema", "EMA 20"], ["bb", "Bollinger"], ["levels", "S/R"], ["rsi", "RSI"], ["macd", "MACD"], ["trades", "Backtest trades"], ["live", "Current trade"], ["past", "Past trades"], ["wait", "Bot checks (WAIT)"]] as const).map(([k, l]) => (
              <label key={k} className="check"><input type="checkbox" checked={ov[k]} onChange={() => tog(k)} />{l}</label>
            ))}
          </div>
        )}
      </div>
      {err && <div className="note bad">Could not load {tf} bars: {err}</div>}
      {data && !data.bars.length && <div className="note">No {tf} data stored yet. Run the backfill (see Settings → Data).</div>}
      <div ref={box} className="chart-box" style={{ height }} />
      <OutlookBox />
      {data && <TradeBox plan={data.plan} sel={sel?.kind === "live" && sel.id !== data.plan?.id ? sel : null} clear={() => setSel(null)} live={live?.stale ? null : live?.price ?? null} lastCheck={data.checks?.[data.checks.length - 1]} />}
      {!compact && data && (
        <div className="row muted" style={{ fontSize: 11 }}>
          <span>Source: {data.sources.join(", ") || "—"}{live && ` · live: ${live.src}${live.stale ? " (live feed down)" : ""}`}</span>
          {synthetic && <span className="chip warn">includes ratio-adjusted COMEX futures history</span>}
          <span>· ▲▼ = walk-forward out-of-sample entries (simulated) · Tap a marker for details · ▲ BUY #n / ▼ SHORT #n = open trade n (timeframe shown) · ■ CLOSE #n = exit that trade · grey dot = bot checked, WAIT · squares = exits</span>
        </div>
      )}
      {!compact && (
        <div className="panel">
          <div className="panel-h"><h3>Signal &amp; trade inspector ({tf})</h3>{sel && <span className="muted">Selected: {sel.strategy} {sel.side} · {sel.outcome} · {sel.r.toFixed(2)}R</span>}</div>
          <div className="panel-b tight scroll" style={{ maxHeight: 300 }}>
            {visTrades.length ? (
              <table className="t">
                <thead><tr><th>Type</th><th>Strategy</th><th>Side</th><th>Entry time (UTC)</th><th className="r">Entry</th><th className="r">Stop</th><th className="r">Target</th><th className="r">Exit</th><th>Outcome</th><th className="r">R</th></tr></thead>
                <tbody>
                  {visTrades.map((t) => (
                    <tr key={`${t.kind}${t.id}`} onClick={() => focus(t)} style={{ cursor: "pointer" }}>
                      <td>{t.kind === "live" ? <span className="chip gold">live {t.tier}</span> : <span className="chip">backtest</span>}</td>
                      <td>{t.strategy}</td>
                      <td className={t.side === "long" ? "up" : "down"}>{t.side}</td>
                      <td className="mono">{new Date(t.entry_ts).toISOString().slice(0, 16).replace("T", " ")}</td>
                      <td className="r">{t.entry.toFixed(2)}</td><td className="r">{t.stop.toFixed(2)}</td><td className="r">{t.target.toFixed(2)}</td>
                      <td className="r">{Number.isFinite(t.exit) ? t.exit.toFixed(2) : "—"}</td>
                      <td>{t.outcome}</td>
                      <td className={`r ${t.r > 0 ? "up" : t.r < 0 ? "down" : ""}`}>{Number.isFinite(t.r) ? t.r.toFixed(2) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : <div className="empty">No signals or walk-forward trades in this window.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

const money = (x: number) => `$${Math.abs(x).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

function TradeBox({ plan, sel, clear, live, lastCheck }: { plan: any; sel: Trade | null; clear: () => void; live: number | null; lastCheck?: number }) {
  // a tapped past trade: short recap
  if (sel) {
    const long = sel.side === "long";
    return (
      <div className="panel"><div className="panel-b stack" style={{ gap: 6 }}>
        <div className="row between"><b className={long ? "up" : "down"}>Past trade: {long ? "BUY" : "SHORT"} #{sel.id} · {tfl(sel.src_tf)}</b><button className="btn" onClick={clear}>Back to current</button></div>
        <div style={{ fontSize: 14 }}>Entry {sel.entry.toFixed(2)} · TP {sel.target.toFixed(2)} · SL {sel.stop.toFixed(2)} · {sel.status}{Number.isFinite(sel.r) ? ` (${sel.r > 0 ? "+" : ""}${sel.r.toFixed(2)}R)` : ""}</div>
      </div></div>
    );
  }
  if (!plan) {
    return (
      <div className="panel"><div className="panel-b">
        <div style={{ fontSize: 22, fontWeight: 700 }}>WAIT</div>
        <div className="muted" style={{ fontSize: 14 }}>No trade right now. The bot checks every 5 minutes{lastCheck ? ` (last check ${new Date(lastCheck).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })})` : ""} and will message you on Telegram the moment there's a BUY or SHORT.</div>
      </div></div>
    );
  }
  const long = plan.side === "long", dir = long ? 1 : -1, oz = plan.size.oz as number;
  const win = oz * Math.abs(plan.target - plan.entry), loss = oz * Math.abs(plan.entry - plan.stop);
  const open = plan.status === "open";
  const pnl = open && live != null ? dir * (live - plan.entry) * oz : null;
  const Row = ({ k, children }: { k: string; children: React.ReactNode }) => (
    <div className="row" style={{ gap: 12, alignItems: "baseline", fontSize: 14 }}><span className="muted" style={{ width: 110, flex: "none" }}>{k}</span><span>{children}</span></div>
  );
  return (
    <div className="panel" style={{ borderLeft: `4px solid ${long ? C.up : C.down}` }}><div className="panel-b stack" style={{ gap: 8 }}>
      <div className="row between">
        <div className="row" style={{ gap: 10, alignItems: "baseline" }}>
          <span className={long ? "up" : "down"} style={{ fontSize: 26, fontWeight: 800 }}>{long ? "BUY" : "SHORT"}</span>
          <span className="muted">#{plan.id} · {tfl(plan.timeframe)} chart · {HOLD[plan.horizon] ?? ""}</span>
        </div>
        <span className={`tier ${plan.tier}`}>{plan.tier}</span>
      </div>
      <Row k={open ? "Position" : "Enter"}>{open ? <>In the trade since <b>{plan.entry.toFixed(2)}</b></> : <>{long ? "Buy" : "Short"} between <b>{plan.entry_low.toFixed(2)}–{plan.entry_high.toFixed(2)}</b></>}</Row>
      <Row k="How much"><b>{plan.size.lots.toFixed(2)} lots</b> ({oz.toFixed(0)} oz) — risks about {money(plan.size.actualRiskUsd)}, {plan.size.riskPct}% of your {money(plan.capital)}</Row>
      <Row k="Take profit"><b className="up">Close at {plan.target.toFixed(2)}</b> (≈ +{money(win)})</Row>
      <Row k="Stop loss"><b className="down">Close at {plan.stop.toFixed(2)}</b> (≈ −{money(loss)})</Row>
      <Row k="Close by"><b>{when(plan.hold_until)}</b> at the latest, if neither level is hit</Row>
      {pnl != null && <Row k="Right now">{live!.toFixed(2)} · <b className={pnl >= 0 ? "up" : "down"}>{pnl >= 0 ? "+" : "−"}{money(pnl)}</b></Row>}
      <div className="muted" style={{ fontSize: 13 }}>
        {plan.why ? `${plan.why}. ` : ""}Historically won {Math.round(plan.win * 100)}% of {plan.n} tests (needs {Math.round(plan.be * 100)}% to break even).
        {plan.tier === "C" && " Tier C: not statistically proven — small size or skip."}
      </div>
      {plan.size.warnings.map((w: string) => <div key={w} className="note warn" style={{ fontSize: 12 }}>{w}</div>)}
      <div className="muted" style={{ fontSize: 12 }}>Telegram sends “CLOSE #{plan.id}” when it's time to exit. Size uses your risk settings (Settings → Risk).</div>
    </div></div>
  );
}

function OutlookBox() {
  const [o, setO] = useState<any>(null);
  useEffect(() => {
    const load = () => !document.hidden && fetch("/api/outlook", { cache: "no-store" }).then((r) => r.json()).then(setO).catch(() => {});
    load();
    const id = setInterval(load, 60_000);
    return () => clearInterval(id);
  }, []);
  if (!o) return null;
  const color = (a: string) => (/BUY/.test(a) ? C.up : /SHORT/.test(a) ? C.down : "#1d1d1f");
  const Cell = ({ title, v }: { title: string; v: { action: string; why: string } }) => (
    <div style={{ flex: "1 1 260px" }}>
      <div className="muted" style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 0.5 }}>{title}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color: color(v.action) }}>{v.action}</div>
      <div style={{ fontSize: 14 }}>{v.why}</div>
    </div>
  );
  return (
    <div className="panel"><div className="panel-b stack" style={{ gap: 10 }}>
      <div className="row" style={{ gap: 20, flexWrap: "wrap", alignItems: "flex-start" }}>
        <Cell title="Next 2 hours" v={o.next2h} />
        <Cell title="Today" v={o.today} />
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.6 }}>
        {o.triggers.map((t: any) => (
          <div key={t.side}><b className={t.side === "BUY" ? "up" : "down"}>{t.side}</b> if a {t.when} → stop {t.stop}, targets {t.targets}{t.against ? " (against the trend: smaller size)" : ""}</div>
        ))}
      </div>
      {o.event && <div className="note warn" style={{ fontSize: 13 }}>⚠️ {o.event.title} at {when(o.event.ts)}: expect a big move, avoid new trades just before it.</div>}
      <div className="muted" style={{ fontSize: 11 }}>Updated {new Date(o.updated).toLocaleTimeString()} · refreshes every minute · range triggers are rules-based, not a tested signal; the trade box below is the bot's actual call.</div>
    </div></div>
  );
}
