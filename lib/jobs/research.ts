// Nightly research: refresh macro & calendar, rediscover patterns, re-run walk-forward tests,
// version any strategy parameter changes, and rebuild the analyst's evidence base.
import { q, q1, setAnalytics } from "../db";
import { MACRO_SERIES, fredObservations } from "../data/fred";
import { yahooDaily } from "../data/yahoo";
import { buildCalendar } from "../data/calendar";
import { tdTimeSeries } from "../data/twelvedata";
import { firstBarTs, loadBars, loadEvents, loadMacro, normalizeDaily, rebuildWeekly, upsertBars, upsertEvents, upsertMacro } from "../data/store";
import { closedFeatures, macroInput, hashParams } from "./common";
import { discoverPatterns } from "../quant/patterns";
import { macroRelationships, macroSnapshot } from "../quant/macro";
import { eventStudy } from "../quant/events";
import { analogStudy } from "../quant/analogs";
import { STRATEGIES } from "../backtest/strategies";
import { walkForward, WF_WINDOWS } from "../backtest/walkforward";
import { getCosts } from "../notify/settings";
import { raiseAlert } from "../notify/dispatch";
import { refreshAssessment } from "./assessment";
import type { TF } from "../config";
import type { Features } from "../quant/features";

export async function research(log: (s: string) => void = console.log, opts: { skipFetch?: boolean } = {}) {
  const run = await q1<{ id: number }>(`INSERT INTO research_runs(kind) VALUES('research') RETURNING id`);
  const runId = run!.id;
  // only one research run at a time: the later of two concurrent runs stops itself
  const other = await q1(`SELECT id FROM research_runs WHERE kind='research' AND status='running' AND id < $1 AND started_at > now() - interval '15 minutes'`, [runId]);
  if (other) {
    await q(`UPDATE research_runs SET status='skipped', finished_at=now() WHERE id=$1`, [runId]);
    throw new Error("Another research run is already in progress — this one was skipped.");
  }
  const summary: any = { notes: [], patterns: {}, strategies: [], versionChanges: [] };
  try {
    // ---------- 1. data refresh
    if (!opts.skipFetch) {
      for (const s of MACRO_SERIES) {
        try { const pts = await fredObservations(s.id); await upsertMacro(s.id, pts, "FRED"); }
        catch (e: any) { summary.notes.push(`FRED ${s.id}: ${e.message}`); }
      }
      try {
        const dxy = await yahooDaily("DX-Y.NYB", 2004);
        await upsertMacro("DXY", dxy.map((b) => ({ date: new Date(b.t).toISOString().slice(0, 10), value: b.c })), "Yahoo DX-Y.NYB");
      } catch (e: any) { summary.notes.push(`DXY (Yahoo): ${e.message}`); }
      try { const cal = await buildCalendar(); await upsertEvents(cal.events); summary.notes.push(...cal.notes); }
      catch (e: any) { summary.notes.push(`calendar: ${e.message}`); }
      try { const d = normalizeDaily(await tdTimeSeries("1day", { outputsize: 40 })); await upsertBars("1day", d, "twelvedata"); await rebuildWeekly(); }
      catch (e: any) { summary.notes.push(`daily refresh: ${e.message}`); }
    }
    log("data refreshed");

    // ---------- 2. features
    const macro = await macroInput();
    const F: Partial<Record<TF, Features>> = {};
    F["1day"] = (await closedFeatures("1day", undefined, macro)) ?? undefined;
    F["4h"] = (await closedFeatures("4h")) ?? undefined;
    F["1h"] = (await closedFeatures("1h", 40000)) ?? undefined;
    F["15min"] = (await closedFeatures("15min", 40000)) ?? undefined;
    if (!F["1day"]) throw new Error("Not enough daily history — run the backfill first.");
    summary.data = Object.fromEntries(Object.entries(F).map(([tf, f]) => [tf, { bars: f!.n, from: f!.bars[0].t, to: f!.bars[f!.n - 1].t, sources: [...new Set(f!.bars.map((b) => b.src))] }]));

    // ---------- 3. pattern discovery
    const costs = await getCosts();
    const costPerTrade = costs.spread + 2 * costs.slippage + (2 * costs.commissionPerLot) / 100;
    for (const tf of ["1day", "4h", "1h"] as TF[]) {
      const f = F[tf];
      if (!f || f.n < 1000) { summary.notes.push(`patterns ${tf}: skipped (only ${f?.n ?? 0} bars)`); continue; }
      const res = discoverPatterns(f, { costPerTrade });
      for (const r of res)
        await q(`INSERT INTO patterns(run_id,key,name,family,timeframe,horizon,direction,status,stats,active_now) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [runId, r.key, r.name, r.family, r.timeframe, r.horizon, r.direction, r.status, JSON.stringify(r.stats), r.activeNow]);
      const cnt = (s: string) => res.filter((r) => r.status === s).length;
      summary.patterns[tf] = { tested: res.length, validated: cnt("validated"), promising: cnt("promising"), failed_oos: cnt("failed_oos"), rejected: cnt("rejected"), insufficient: cnt("insufficient") };
      log(`patterns ${tf}: ${res.length} tests, ${cnt("validated")} validated`);
    }
    // indicator usefulness by family
    const fam = await q<any>(`SELECT family, count(*)::int tested, count(*) FILTER (WHERE status='validated')::int validated,
        count(*) FILTER (WHERE status='failed_oos')::int failed_oos FROM patterns WHERE run_id=$1 GROUP BY family ORDER BY 3 DESC`, [runId]);
    await setAnalytics("indicator_usefulness", fam);

    // ---------- 4. walk-forward strategy tests + versioning
    for (const s of STRATEGIES) {
      for (const tf of s.tfs) {
        const f = F[tf];
        const w = WF_WINDOWS[tf];
        if (!f || !w || f.n < w.train + w.test + 220) { summary.notes.push(`${s.id} ${tf}: insufficient history`); continue; }
        if (s.needsMacro && !Number.isFinite(f.macroChange("DFII10", 20)[f.n - 1])) { summary.notes.push(`${s.id}: macro data missing`); continue; }
        const t0 = Date.now();
        const wf = walkForward(f, s, costs, w);
        const oos = wf.oos ? { ...wf.oos, regimes: wf.regimes, recent: wf.recent, bySide: wf.bySide, byYear: wf.byYear, folds: wf.folds, oosFrom: wf.oosFrom } : null;
        const active = await q1<any>(`SELECT id, params FROM strategy_versions WHERE strategy=$1 AND timeframe=$2 AND active`, [s.id, tf]);
        let versionId: number | null = active?.id ?? null;
        if (!wf.current || !oos) {
          if (active) {
            await q(`UPDATE strategy_versions SET active=false WHERE id=$1`, [active.id]);
            summary.versionChanges.push({ strategy: s.id, tf, change: "retired", reason: "No parameter set met the minimum trade count / score on the latest training window" });
          }
          versionId = null;
        } else if (!active || hashParams(active.params) !== hashParams(wf.current.params)) {
          if (active) await q(`UPDATE strategy_versions SET active=false WHERE id=$1`, [active.id]);
          const reason = active ? `Walk-forward re-optimisation: ${JSON.stringify(active.params)} → ${JSON.stringify(wf.current.params)}` : "Initial walk-forward selection";
          const v = await q1<{ id: number }>(`INSERT INTO strategy_versions(strategy,timeframe,params,params_hash,run_id,reason,oos_metrics,is_metrics,regimes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
            [s.id, tf, JSON.stringify(wf.current.params), hashParams(wf.current.params), runId, reason, JSON.stringify(oos), JSON.stringify(wf.isBest), JSON.stringify(wf.regimes)]);
          versionId = v!.id;
          summary.versionChanges.push({ strategy: s.id, tf, change: active ? "params changed" : "created", reason, versionId });
        } else {
          await q(`UPDATE strategy_versions SET oos_metrics=$2, is_metrics=$3, regimes=$4, run_id=$5 WHERE id=$1`, [active.id, JSON.stringify(oos), JSON.stringify(wf.isBest), JSON.stringify(wf.regimes), runId]);
        }
        if (versionId) {
          await q(`DELETE FROM wf_trades WHERE version_id=$1`, [versionId]);
          const tr = wf.oosTrades;
          if (tr.length)
            await q(`INSERT INTO wf_trades(version_id,side,entry_ts,entry,exit_ts,exit,stop,target,r,outcome,regime)
              SELECT $1, s, to_timestamp(et/1000.0), e, to_timestamp(xt/1000.0), x, st, tg, r, o, rg
              FROM unnest($2::text[],$3::float8[],$4::float8[],$5::float8[],$6::float8[],$7::float8[],$8::float8[],$9::float8[],$10::text[],$11::text[]) AS z(s,et,e,xt,x,st,tg,r,o,rg)`,
              [versionId, tr.map((t) => (t.side > 0 ? "long" : "short")), tr.map((t) => t.entryTs), tr.map((t) => t.entry), tr.map((t) => t.exitTs), tr.map((t) => t.exit),
                tr.map((t) => t.stopPx), tr.map((t) => t.targetPx), tr.map((t) => t.r), tr.map((t) => t.outcome), tr.map((t) => t.regime)]);
        }
        summary.strategies.push({ strategy: s.id, tf, versionId, ms: Date.now() - t0,
          oosTrades: oos?.trades ?? 0, oosExpR: oos?.expectancyR ?? null, oosPF: oos?.profitFactor ?? null, oosWin: oos?.winRate ?? null,
          isExpR: wf.isBest?.metrics.expectancyR ?? null, current: wf.current?.params ?? null });
        log(`wf ${s.id} ${tf}: ${oos?.trades ?? 0} OOS trades, exp ${oos?.expectancyR?.toFixed(3) ?? "n/a"}R (${Date.now() - t0}ms)`);
      }
    }

    // ---------- 5. macro, events, analogs
    const d1 = F["1day"]!;
    const series = [...MACRO_SERIES, { id: "DXY", name: "US Dollar Index (DXY)", freq: "D" as const, lagDays: 1, unit: "index", role: "USD strength" }];
    const loaded = await Promise.all(series.map(async (s) => ({ ...s, points: await loadMacro(s.id) })));
    const rels = macroRelationships(d1.bars, loaded.filter((s) => s.freq === "D").map((s) => ({ id: s.id, name: s.name, unit: s.unit, points: s.points, pct: ["DTWEXBGS", "DXY", "VIXCLS"].includes(s.id) })));
    await setAnalytics("macro", { relationships: rels, snapshot: macroSnapshot(loaded), series: loaded.map((s) => ({ id: s.id, name: s.name, role: s.role, unit: s.unit, freq: s.freq, n: s.points.length })) });
    const events = await loadEvents({});
    const h1All = F["1h"]?.bars ?? [];
    await setAnalytics("events", { stats: eventStudy(d1.bars, h1All, events), count: events.length });
    await setAnalytics("analogs", analogStudy(d1));
    log("macro/events/analogs done");

    // ---------- 6. headlines (context only — not used in any signal)
    try {
      const u = "https://api.gdeltproject.org/api/v2/doc/doc?query=%22gold%20price%22%20sourcelang:english&mode=artlist&maxrecords=15&format=json&sort=datedesc&timespan=2d";
      const j: any = await (await fetch(u)).json();
      await setAnalytics("headlines", (j.articles ?? []).map((a: any) => ({ title: a.title, url: a.url, domain: a.domain, seen: a.seendate })));
    } catch (e: any) { summary.notes.push(`headlines: ${e.message}`); }

    await refreshAssessment({ reason: "research", force: true });
    await q(`UPDATE research_runs SET status='ok', finished_at=now(), summary=$2 WHERE id=$1`, [runId, JSON.stringify(summary)]);
    for (const c of summary.versionChanges)
      await raiseAlert({ kind: "system", severity: "low", title: `Strategy ${c.change}: ${c.strategy} ${c.tf}`, body: c.reason, dedupeKey: `ver:${runId}:${c.strategy}:${c.tf}`, url: "/lab" });
    // keep the 10 most recent runs' pattern tables
    await q(`DELETE FROM research_runs WHERE kind='research' AND id < (SELECT min(id) FROM (SELECT id FROM research_runs WHERE kind='research' ORDER BY id DESC LIMIT 10) z)`);
    return summary;
  } catch (e: any) {
    summary.error = String(e?.message ?? e);
    await q(`UPDATE research_runs SET status='error', finished_at=now(), summary=$2 WHERE id=$1`, [runId, JSON.stringify(summary)]);
    throw e;
  }
}
