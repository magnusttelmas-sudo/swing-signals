// Event study: how gold has historically moved around scheduled US macro releases.
// Note: consensus forecasts ("surprises") are not available from free sources, so we measure
// the SIZE and direction of the reaction, not its relationship to the surprise.
import type { Bar, CalEvent } from "../types";
import { mean, tTest } from "./stats";

export interface EventStat {
  kind: string; n: number;
  dailyAbsMovePct: number; normalDailyAbsPct: number; dailyRatio: number; dailyP: number; pctUp: number;
  hourly?: { n: number; absMovePct: number; normalAbsPct: number; ratio: number; p: number };
  typicalMoveUsd: number;
}

export function eventStudy(daily: Bar[], hourly: Bar[], events: CalEvent[], now = Date.now()): EventStat[] {
  const out: EventStat[] = [];
  const dIdx = new Map(daily.map((b, i) => [new Date(b.t).toISOString().slice(0, 10), i]));
  const hIdx = new Map(hourly.map((b, i) => [b.t, i]));
  const absD = daily.map((b, i) => (i ? Math.abs(Math.log(b.c / daily[i - 1].c)) * 100 : NaN));
  const price = daily[daily.length - 1]?.c ?? NaN;
  const kinds = [...new Set(events.map((e) => e.kind))];
  for (const kind of kinds) {
    const evs = events.filter((e) => e.kind === kind && e.ts < now);
    const evDays = new Set(evs.map((e) => new Date(e.ts).toISOString().slice(0, 10)));
    const ex: number[] = [], absE: number[] = [], normals: number[] = [];
    let up = 0;
    for (const e of evs) {
      const i = dIdx.get(new Date(e.ts).toISOString().slice(0, 10));
      if (i == null || i < 1) continue;
      // baseline: mean abs move of non-event days in the surrounding ±120 trading days
      const win: number[] = [];
      for (let j = Math.max(1, i - 120); j < Math.min(daily.length, i + 120); j++) {
        if (!evDays.has(new Date(daily[j].t).toISOString().slice(0, 10))) win.push(absD[j]);
      }
      if (win.length < 30) continue;
      const base = mean(win);
      absE.push(absD[i]); normals.push(base); ex.push(absD[i] - base);
      if (daily[i].c > daily[i - 1].c) up++;
    }
    if (absE.length < 8) continue;
    const tt = tTest(ex);
    const st: EventStat = {
      kind, n: absE.length,
      dailyAbsMovePct: mean(absE), normalDailyAbsPct: mean(normals), dailyRatio: mean(absE) / mean(normals),
      dailyP: tt.p, pctUp: up / absE.length, typicalMoveUsd: (mean(absE) / 100) * price,
    };
    // Hourly reaction: from open of the release hour to close of the following hour
    if (hourly.length > 500) {
      const hx: number[] = [], hn: number[] = [], hd: number[] = [];
      for (const e of evs) {
        const k = hIdx.get(Math.floor(e.ts / 36e5) * 36e5);
        if (k == null || k + 1 >= hourly.length) continue;
        const move = Math.abs(Math.log(hourly[k + 1].c / hourly[k].o)) * 100;
        // same 2-hour window on the 20 prior non-event weekdays
        const hr = new Date(e.ts).getUTCHours();
        const norms: number[] = [];
        for (let j = k - 24; j > 0 && norms.length < 20 && k - j < 24 * 40; j -= 24) {
          if (new Date(hourly[j].t).getUTCHours() !== hr || j + 1 >= hourly.length) continue;
          if (evDays.has(new Date(hourly[j].t).toISOString().slice(0, 10))) continue;
          norms.push(Math.abs(Math.log(hourly[j + 1].c / hourly[j].o)) * 100);
        }
        if (norms.length < 8) continue;
        const nb = mean(norms);
        hx.push(move); hn.push(nb); hd.push(move - nb);
      }
      if (hx.length >= 6) st.hourly = { n: hx.length, absMovePct: mean(hx), normalAbsPct: mean(hn), ratio: mean(hx) / mean(hn), p: tTest(hd).p };
    }
    out.push(st);
  }
  return out.sort((a, b) => b.dailyRatio - a.dailyRatio);
}
