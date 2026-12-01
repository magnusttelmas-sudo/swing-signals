// Runs every ~5 minutes: ingest prices → track signals → generate new signals on closed bars → alerts → snapshot.
import { q, q1, getAnalytics, setAnalytics } from "../db";
import { tdTimeSeries } from "../data/twelvedata";
import { lastBarTs, loadBars, normalizeDaily, reaggregateFrom1m, rebuildWeekly, upsertBars, loadEvents, pruneBars, dataStatus } from "../data/store";
import { closedFeatures, latestPatterns, activeVersions, macroInput } from "./common";
import { buildSignal, type Context } from "../signals/generate";
import { evaluateSignal } from "../signals/evaluate";
import { livePerformance } from "../signals/performance";
import { raiseAlert } from "../notify/dispatch";
import { getAlertSettings, getCosts } from "../notify/settings";
import { setupsFor } from "../quant/setups";
import { keyLevels } from "../quant/levels";
import { median } from "../quant/stats";
import { refreshAssessment } from "./assessment";
import { TF_MINUTES, horizonOf, type TF } from "../config";
import type { Features } from "../quant/features";
const RANK: Record<string, number> = { A: 3, B: 2, C: 1 };
const HOLD_TXT: Record<string, string> = { intraday: "Intraday trade: hold minutes to hours", short: "Short-term trade: hold ~1–3 days", swing: "Swing trade: hold ~1–4 weeks" };

const SIGNAL_TFS: TF[] = ["15min", "1h", "4h", "1day"];
const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "n/a");

export async function tick(log: (s: string) => void = () => {}) {
  const now = Date.now();
  const state = ((await getAnalytics<any>("tick_state"))?.value ?? {}) as { lastDaily?: number; lastProcessed?: Record<string, number>; lastPrune?: number };
  state.lastProcessed ??= {};

  // ---------- 1. ingest
  const last1 = await lastBarTs("1min");
  const gapMin = last1 ? Math.ceil((now - last1) / 60_000) + 3 : 1500;
  if (gapMin > 4800) {
    // long outage: refill higher timeframes directly
    for (const tf of ["1h", "15min", "5min"] as TF[]) {
      const n = Math.min(5000, Math.ceil(gapMin / TF_MINUTES[tf]) + 5);
      await upsertBars(tf, await tdTimeSeries(tf, { outputsize: n }), "twelvedata");
    }
    log(`gap ${gapMin}min → refilled 1h/15min/5min`);
  }
  const m1 = await tdTimeSeries("1min", { outputsize: Math.min(5000, gapMin) });
  if (m1.length) {
    await upsertBars("1min", m1, "twelvedata");
    await reaggregateFrom1m(Math.min(m1[0].t, last1 ?? m1[0].t));
  }
  log(`1min +${m1.length}`);
  if (!state.lastDaily || now - state.lastDaily > 55 * 60_000) {
    const d = normalizeDaily(await tdTimeSeries("1day", { outputsize: 10 }));
    if (d.length) await upsertBars("1day", d, "twelvedata");
    await rebuildWeekly();
    state.lastDaily = now;
  }

  // ---------- 2. track existing signals
  const costs = await getCosts();
  const perSide = costs.spread / 2 + costs.slippage;
  const open = await q<any>(`SELECT id, side, extract(epoch from bar_ts)*1000 bar_ts, entry_low, entry_high, stop, target,
      extract(epoch from valid_until)*1000 valid_until, extract(epoch from max_hold_until)*1000 max_hold_until, status,
      extract(epoch from filled_at)*1000 filled_at, fill_price, timeframe, strategy, horizon, tier FROM signals WHERE status IN ('pending','open')`);
  for (const s of open) {
    const sig = { ...s, bar_ts: +s.bar_ts, valid_until: +s.valid_until, max_hold_until: +s.max_hold_until, filled_at: s.filled_at ? +s.filled_at : null };
    const from = sig.bar_ts + TF_MINUTES[s.timeframe as TF] * 60_000;
    let bars = await loadBars("1min", { from });
    if (!bars.length || bars[0].t > from + 10 * 60_000) bars = await loadBars("5min", { from });
    // once filled, only bars AFTER the fill bar matter (the fill bar itself was already checked)
    const closedBars = bars.filter((b) => b.t + 60_000 <= now && (sig.status !== "open" || sig.filled_at == null || b.t > sig.filled_at));
    const u = evaluateSignal(sig, closedBars, perSide, now);
    if (!u) continue;
    await q(`UPDATE signals SET status=$2, filled_at=COALESCE(to_timestamp($3/1000.0), filled_at), fill_price=COALESCE($4, fill_price),
      closed_at=to_timestamp($5/1000.0), exit_price=$6, r_multiple=$7 WHERE id=$1`,
      [u.id, u.status, u.filled_at ?? null, u.fill_price ?? null, u.closed_at ?? null, u.exit_price ?? null, u.r_multiple ?? null]);
    const label = `${s.side === "long" ? "BUY" : "SHORT"} #${s.id} (${s.strategy} ${s.timeframe})`;
    if (u.status === "invalidated" || u.status === "unfilled")
      await raiseAlert({ kind: "invalidation", severity: u.status === "invalidated" ? "medium" : "low", horizon: s.horizon, tier: s.tier,
        title: `CANCEL ${label} — don't enter`, body: `${u.note}. Never entered, so there is nothing to close.`, dedupeKey: `inv:${s.id}`, url: "/signals" });
    else if (u.status === "won" || u.status === "lost" || u.status === "expired")
      await raiseAlert({ kind: "outcome", severity: "medium", horizon: s.horizon, tier: s.tier,
        title: `CLOSE #${s.id} now — ${u.status === "won" ? "target hit" : u.status === "lost" ? "stop hit" : "time exit"} (${fx(u.r_multiple ?? NaN)}R)`,
        body: `Close your ${label} position. ${u.note} at ${fx(u.exit_price ?? NaN)}. Entry was ${fx(u.fill_price ?? NaN)}.`, dedupeKey: `out:${s.id}`, url: "/signals" });
  }

  // ---------- 3. new signals on freshly closed bars
  const macro = await macroInput();
  const feats: Partial<Record<TF, Features>> = {};
  for (const tf of SIGNAL_TFS) {
    const f = await closedFeatures(tf, tf === "1day" ? undefined : 3000, tf === "1day" ? macro : undefined);
    if (f) feats[tf] = f;
  }
  const patterns = await latestPatterns();
  const versions = await activeVersions();
  const events = await loadEvents({ from: now - 864e5, to: now + 30 * 864e5 });
  const nextEvent = events.find((e) => e.ts > now) ?? null;
  const assessment = (await q1<any>(`SELECT payload FROM assessments ORDER BY id DESC LIMIT 1`))?.payload;
  const macroBias = assessment?.components?.find((c: any) => c.name === "Macro backdrop")?.value ?? null;
  const closedRows = await q<any>(`SELECT s.strategy, s.timeframe, s.horizon, s.tier, s.regime, s.side, s.status, s.r_multiple, s.version_id,
      (s.stats->>'winRate')::float AS expected_win, s.created_at FROM signals s WHERE status IN ('won','lost','expired','reversed')`);
  const deteriorating = new Set(livePerformance(closedRows).health.filter((h) => h.status === "deteriorating").map((h) => h.key));
  const settings = await getAlertSettings();
  let created = 0;

  for (const tf of SIGNAL_TFS) {
    const f = feats[tf];
    if (!f) continue;
    const lastClosed = f.bars[f.n - 1].t;
    if ((state.lastProcessed[tf] ?? 0) >= lastClosed) continue;
    state.lastProcessed[tf] = lastClosed;
    // validated patterns firing on this bar (re-detected live)
    const validatedActive: Context["validatedActive"] = [];
    for (const p of patterns.filter((p: any) => p.status === "validated" && p.timeframe === tf)) {
      const s = setupsFor(tf).find((x) => x.key === p.key);
      if (s && s.detect(f)[f.n - 1]) validatedActive.push({ key: p.key, name: p.name, direction: p.direction, timeframe: tf, horizon: p.horizon, oosHit: p.stats.oos.hit, oosN: p.stats.oos.n });
    }
    // breakout / reversal alerts
    for (const key of ["brk20_up", "brk20_dn", "fake_up", "fake_dn", "double_top", "double_bottom", "squeeze_up", "squeeze_dn"]) {
      if (tf === "15min") break;
      const s = setupsFor(tf).find((x) => x.key === key);
      if (!s || !s.detect(f)[f.n - 1]) continue;
      const ps = patterns.filter((p: any) => p.key === key && p.timeframe === tf);
      const best = ps.sort((a: any, b: any) => (a.status === "validated" ? -1 : 1) - (b.status === "validated" ? -1 : 1))[0];
      const validated = best?.status === "validated";
      await raiseAlert({
        kind: "breakout", severity: validated ? "medium" : "low", horizon: horizonOf(tf),
        title: `${s.name} — ${tf} at ${fx(f.c[f.n - 1])}`,
        body: best ? `Historical test (${best.horizon} bars): ${best.status}. OOS hit ${fx(best.stats.oos.hit * 100, 0)}% vs base ${fx(best.stats.oos.baseHit * 100, 0)}% over ${best.stats.oos.n} events.` : "Pattern not yet tested (run research).",
        dedupeKey: `brk:${key}:${tf}:${lastClosed}`, url: "/chart",
      });
    }
    for (const v of versions.filter((v: any) => v.timeframe === tf)) {
      const ctx: Context = { validatedActive, macroBias, nextHighImpact: nextEvent ? { title: nextEvent.title, ts: nextEvent.ts } : null, volRank: f.volRank[f.n - 1] };
      const sg = buildSignal(f, v, ctx);
      if (!sg) continue;
      if (deteriorating.has(`${sg.strategy}|${sg.timeframe}`)) {
        sg.tier = "C";
        sg.explanation.risks.unshift("Live results for this strategy are significantly below its out-of-sample expectation — downgraded.");
      }
      // one trader, one position: never BUY and SHORT at the same time
      const cur = await q1<any>(`SELECT id, side, tier, status, fill_price, stop, strategy, timeframe FROM signals WHERE status IN ('pending','open') ORDER BY created_at LIMIT 1`);
      if (cur) {
        if (cur.side === sg.side) continue; // already positioned this way
        if (RANK[sg.tier] <= RANK[cur.tier]) continue; // opposite call that isn't stronger: keep the current trade
        // stronger opposite call: exit the current trade first, then open the new one
        const px = f.c[f.n - 1], was = `${cur.side === "long" ? "BUY" : "SHORT"} #${cur.id} (${cur.strategy} ${cur.timeframe})`;
        if (cur.status === "open") {
          const r = (cur.side === "long" ? 1 : -1) * (px - cur.fill_price) / Math.abs(cur.fill_price - cur.stop);
          await q(`UPDATE signals SET status='reversed', closed_at=now(), exit_price=$2, r_multiple=$3 WHERE id=$1`, [cur.id, px, r]);
          await raiseAlert({ kind: "outcome", severity: "high", horizon: sg.horizon, title: `CLOSE #${cur.id} now — stronger opposite signal (${fx(r)}R)`,
            body: `Close your ${was} at ~${fx(px)}. A tier ${sg.tier} ${sg.side === "long" ? "BUY" : "SHORT"} outranks it; that trade follows in the next message.`, dedupeKey: `rev:${cur.id}`, url: "/signals" });
        } else {
          await q(`UPDATE signals SET status='cancelled', closed_at=now() WHERE id=$1`, [cur.id]);
          await raiseAlert({ kind: "outcome", severity: "high", horizon: sg.horizon, title: `CANCEL #${cur.id} — don't enter`,
            body: `${was} was never filled and is replaced by a stronger opposite signal.`, dedupeKey: `rev:${cur.id}`, url: "/signals" });
        }
      }
      const ins = await q1<{ id: number }>(
        `INSERT INTO signals(strategy,version_id,timeframe,horizon,side,bar_ts,price,entry_low,entry_high,stop,target,rr,tier,model_confidence,stats,explanation,valid_until,max_hold_until,regime)
         VALUES($1,$2,$3,$4,$5,to_timestamp($6/1000.0),$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,to_timestamp($17/1000.0),to_timestamp($18/1000.0),$19)
         ON CONFLICT DO NOTHING RETURNING id`,
        [sg.strategy, sg.versionId, sg.timeframe, sg.horizon, sg.side, sg.barTs, sg.price, sg.entryLow, sg.entryHigh, sg.stop, sg.target, sg.rr, sg.tier,
          sg.modelConfidence, JSON.stringify(sg.stats), JSON.stringify(sg.explanation), sg.validUntil, sg.maxHoldUntil, sg.regime],
      );
      if (!ins) continue;
      created++;
      const act = sg.side === "long" ? "BUY" : "SHORT";
      await raiseAlert({
        kind: "signal", severity: sg.tier === "A" ? "high" : sg.tier === "B" ? "medium" : "low", horizon: sg.horizon, tier: sg.tier,
        title: `${act} #${ins.id} · XAU/USD · ${sg.timeframe} · tier ${sg.tier}`,
        body: [
          ...(sg.tier === "C" ? ["⚠️ Tier C — not statistically supported (informational)"] : []),
          `${HOLD_TXT[sg.horizon] ?? ""} (${sg.timeframe} chart)`,
          `1. ${act} between ${fx(sg.entryLow)}–${fx(sg.entryHigh)} (now ${fx(sg.price)})`,
          `2. CLOSE #${ins.id} in profit at ${fx(sg.target)}`,
          `3. CLOSE #${ins.id} at a loss if price ${sg.side === "long" ? "falls" : "rises"} to ${fx(sg.stop)}`,
          `4. Otherwise CLOSE #${ins.id} by ${new Date(sg.maxHoldUntil).toUTCString().slice(0, 22)} UTC`,
          `R:R 1:${fx(sg.rr, 1)}`,
          `OOS win ${fx(sg.stats.winRate * 100, 0)}% (n=${sg.stats.n}, need ${fx(sg.stats.breakeven * 100, 0)}%) | exp ${fx(sg.stats.expectancyR)}R`,
          `${sg.strategy}: ${sg.explanation.why[0] ?? ""}`,
          `You'll get "CLOSE #${ins.id}" here when it's time to exit.`,
        ].join("\n"),
        dedupeKey: `sig:${ins.id}`, url: `/signals#s${ins.id}`, payload: { signalId: ins.id },
      });
    }
  }

  // ---------- 4. market-condition alerts
  const h1 = feats["1h"], d1 = feats["1day"], m15 = feats["15min"];
  const m1Last = (await loadBars("1min", { limit: 1 }))[0];
  const price = m1Last?.c ?? h1?.c[h1.n - 1] ?? d1?.c[d1.n - 1];
  if (price && d1) {
    const a = d1.atr(14)[d1.n - 1];
    const bucket = Math.floor(now / (settings.levelCooldownHours * 36e5));
    const lv = keyLevels(d1, d1.n - 1, 3, { k: 3, lookback: 250 });
    for (const l of [...lv.supports, ...lv.resistances]) {
      if (l.touches < 3 || Math.abs(price - l.price) > 0.15 * a) continue;
      await raiseAlert({ kind: "level", severity: "medium", horizon: "swing",
        title: `Gold ${fx(price)} at daily ${l.type} ${fx(l.price)}`,
        body: `${l.touches}-touch ${l.type} (last tested ${new Date(l.lastTouch).toISOString().slice(0, 10)}). Distance ${fx(Math.abs(price - l.price))} ≈ ${fx(Math.abs(price - l.price) / a, 2)} ATR. Watch for ${l.type === "support" ? "a bounce or a breakdown" : "a rejection or a breakout"}.`,
        dedupeKey: `lvl:${Math.round(l.price)}:${bucket}`, url: "/chart" });
    }
  }
  if (m15) {
    const k = m15.n - 1, tr = m15.tr;
    const med = median(Array.from(tr.subarray(Math.max(0, k - 400), k)));
    if (med > 0 && tr[k] > settings.volSpikeMultiple * med)
      await raiseAlert({ kind: "volatility", severity: "high", horizon: "intraday",
        title: `Volatility spike: 15m range $${fx(tr[k])} (${fx(tr[k] / med, 1)}× normal)`,
        body: `Gold ${m15.c[k] > m15.o[k] ? "jumped" : "dropped"} to ${fx(m15.c[k])}. Spreads and slippage likely wider; stops may need room.`,
        dedupeKey: `vol:${m15.bars[k].t}`, url: "/" });
  }
  const evStats = (await getAnalytics<any>("events"))?.value?.stats ?? [];
  for (const e of events.filter((e) => e.ts > now && e.ts - now <= settings.eventLeadHours * 36e5)) {
    const st = evStats.find((s: any) => s.kind === e.kind);
    await raiseAlert({ kind: "event", severity: "high", horizon: "intraday",
      title: `${e.title} at ${new Date(e.ts).toUTCString().slice(17, 22)} UTC`,
      body: st ? `Historically gold moves ±${fx(st.dailyAbsMovePct)}% on ${e.kind} days (${fx(st.dailyRatio, 1)}× normal, n=${st.n}); ${fx(st.pctUp * 100, 0)}% of them closed up. Consider tightening risk on open positions.` : "High-impact US release.",
      dedupeKey: `evt:${e.kind}:${e.ts}`, url: "/macro" });
  }

  // ---------- 5. snapshot, assessment, housekeeping
  await writeSnapshot(price ?? null, m1Last?.t ?? null, d1 ?? null, h1 ?? null, events);
  await refreshAssessment({ reason: "tick" }).catch((e) => log(`assessment: ${e.message}`));
  if (!state.lastPrune || now - state.lastPrune > 864e5) { await pruneBars(); state.lastPrune = now; }
  await setAnalytics("tick_state", state);
  return { ingested1m: m1.length, tracked: open.length, newSignals: created };
}

async function writeSnapshot(price: number | null, priceTs: number | null, d1: Features | null, h1: Features | null, events: { ts: number; title: string; kind: string }[]) {
  const now = Date.now();
  const daily = await loadBars("1day", { limit: 3 });
  const today = daily.filter((b) => b.t + 864e5 > now)[0];
  const prevClose = daily.filter((b) => b.t + 864e5 <= now).slice(-1)[0]?.c ?? null;
  const st = await dataStatus();
  await setAnalytics("snapshot", {
    price, priceTs, source: "Twelve Data XAU/USD (1-min bars)",
    prevClose, changePct: price && prevClose ? (price / prevClose - 1) * 100 : null,
    dayHigh: today?.h ?? null, dayLow: today?.l ?? null,
    trend: { daily: d1 ? d1.trend(d1.n - 1) : null, h1: h1 ? h1.trend(h1.n - 1) : null },
    vol: d1 ? { atr: d1.atr(14)[d1.n - 1], rank: d1.volRank[d1.n - 1], label: d1.vol(d1.n - 1) } : null,
    nextEvents: events.filter((e) => e.ts > now).slice(0, 5),
    data: st.map((s) => ({ tf: s.tf, count: s.count, last: s.last, stale: s.stale, ageMin: s.ageMin, sources: s.sources })),
    updatedAt: now,
  });
}
