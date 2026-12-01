import { describe, it, expect } from "vitest";
import { synthBars } from "./synthetic";
import { Features } from "../lib/quant/features";
import * as I from "../lib/quant/indicators";
import { tPValue, binomTest, wilson, bhAdjust, binomUpper } from "../lib/quant/stats";
import { STRATEGIES } from "../lib/backtest/strategies";
import { simulate, metrics } from "../lib/backtest/engine";
import { SETUPS, setupsFor } from "../lib/quant/setups";
import { discoverPatterns } from "../lib/quant/patterns";
import { walkForward } from "../lib/backtest/walkforward";
import { aggregate, normalizeDaily, bucketStart } from "../lib/data/store";
import { etToUtc } from "../lib/data/calendar";

describe("stats", () => {
  it("t p-values", () => {
    expect(tPValue(2.042, 30)).toBeCloseTo(0.05, 2);
    expect(tPValue(0, 10)).toBeCloseTo(1, 5);
  });
  it("binomial", () => {
    expect(binomTest(50, 100, 0.5)).toBeCloseTo(1, 1);
    expect(binomTest(65, 100, 0.5)).toBeLessThan(0.005);
    expect(binomUpper(60, 100, 0.5)).toBeCloseTo(0.0284, 3);
  });
  it("wilson + BH", () => {
    const w = wilson(50, 100); expect(w.lo).toBeCloseTo(0.4038, 3); expect(w.hi).toBeCloseTo(0.5962, 3);
    const q = bhAdjust([0.01, 0.04, 0.03, 0.5]); expect(q[0]).toBeCloseTo(0.04, 5); expect(q[3]).toBeCloseTo(0.5, 5);
  });
});

describe("indicators", () => {
  it("SMA/RSI/ATR sane", () => {
    const c = [1, 2, 3, 4, 5];
    expect(Array.from(I.sma(c, 3)).slice(2)).toEqual([2, 3, 4]);
    const up = Array.from({ length: 30 }, (_, i) => 100 + i);
    expect(I.rsi(up, 14)[29]).toBe(100);
  });
});

describe("no look-ahead", () => {
  const full = synthBars(1500);
  const cut = 1100;
  const fFull = new Features(full, "1day");
  const fCut = new Features(full.slice(0, cut), "1day");
  it("indicators identical on truncated history", () => {
    for (const [a, b] of [[fFull.rsi(14), fCut.rsi(14)], [fFull.atr(14), fCut.atr(14)], [fFull.sma(200), fCut.sma(200)], [fFull.macd.signal, fCut.macd.signal], [fFull.volRank, fCut.volRank], [fFull.bbWidthRank, fCut.bbWidthRank], [fFull.adx, fCut.adx], [fFull.hi(20), fCut.hi(20)]] as const)
      for (let i = 0; i < cut; i++) expect(Number.isNaN(a[i]) ? NaN : a[i]).toEqual(Number.isNaN(b[i]) ? NaN : b[i]);
  });
  it("setup detectors identical on truncated history", () => {
    for (const s of setupsFor("1day")) {
      const a = s.detect(fFull), b = s.detect(fCut);
      for (let i = 0; i < cut - 1; i++) if (a[i] !== b[i]) throw new Error(`${s.key} differs at ${i}`);
    }
  });
  it("strategy trades identical on truncated history", () => {
    for (const s of STRATEGIES.filter((x) => x.tfs.includes("1day") && !x.needsMacro)) {
      const a = simulate(fFull, s, s.defaults).filter((t) => t.exitIdx < cut - 1);
      const b = simulate(fCut, s, s.defaults);
      expect(b.map((t) => [t.entryIdx, t.exitIdx, t.r])).toEqual(a.slice(0, b.length).map((t) => [t.entryIdx, t.exitIdx, t.r]));
    }
  });
});

describe("engine", () => {
  it("costs reduce returns and stop-first is pessimistic", () => {
    const f = new Features(synthBars(2000, 1440, 3), "1day");
    const s = STRATEGIES.find((x) => x.id === "donchian_breakout")!;
    const net = simulate(f, s, s.defaults);
    const gross = simulate(f, s, s.defaults, { costs: { spread: 0, slippage: 0, commissionPerLot: 0 } });
    expect(net.length).toBeGreaterThan(5);
    expect(metrics(net, f).expectancyR).toBeLessThan(metrics(gross, f).expectancyR);
    for (const t of net) { expect(t.entryIdx).toBe(t.signalIdx + 1); expect(t.r).toBeGreaterThanOrEqual(-1.6); }
  });
  it("random walk → walk-forward finds no robust edge", () => {
    const f = new Features(synthBars(3000, 1440, 11, 0), "1day");
    const wf = walkForward(f, STRATEGIES[0], { spread: 0.3, slippage: 0.1, commissionPerLot: 0 });
    if (wf.oos) expect(Math.abs(wf.oos.expectancyT)).toBeLessThan(3);
  });
});

describe("pattern discovery on pure noise", () => {
  it("rejects almost everything", () => {
    const f = new Features(synthBars(4000, 1440, 21, 0), "1day");
    const res = discoverPatterns(f);
    const validated = res.filter((r) => r.status === "validated");
    expect(res.length).toBeGreaterThan(50);
    expect(validated.length / res.length).toBeLessThan(0.05);
  });
});

describe("data utils", () => {
  it("aggregation & weekend merge", () => {
    const m = synthBars(600, 1, 5);
    const h = aggregate(m, "1h");
    expect(h.length).toBeGreaterThanOrEqual(10);
    expect(h[0].t % 36e5).toBe(0);
    expect(bucketStart(Date.UTC(2026, 11, 3, 15), "1week")).toBe(Date.UTC(2026, 10, 30));
    const d = normalizeDaily([{ t: Date.UTC(2026, 10, 29), o: 1, h: 2, l: 0.5, c: 1.5 }, { t: Date.UTC(2026, 10, 30), o: 1.5, h: 1.8, l: 1.2, c: 1.6 }]);
    expect(d).toHaveLength(1); expect(d[0].o).toBe(1); expect(d[0].l).toBe(0.5);
  });
  it("ET→UTC with DST", () => {
    expect(new Date(etToUtc("2026-07-15", 8, 30)).toISOString()).toBe("2026-07-15T12:30:00.000Z");
    expect(new Date(etToUtc("2026-12-09", 14, 0)).toISOString()).toBe("2026-12-09T19:00:00.000Z");
  });
});

import { tierOf } from "../lib/signals/generate";
describe("signal tiers on pure noise", () => {
  it("no strategy earns tier A on random walks (multiple-testing guard)", () => {
    let a = 0, b = 0, total = 0;
    for (const seed of [101, 202, 303]) {
      const f = new Features(synthBars(3500, 1440, seed, 0), "1day");
      for (const s of STRATEGIES.filter((x) => x.tfs.includes("1day") && !x.needsMacro)) {
        const wf = walkForward(f, s, { spread: 0.3, slippage: 0.1, commissionPerLot: 0 });
        if (!wf.oos) continue;
        total++;
        const t = tierOf(wf.oos, 2);
        if (t === "A") a++; if (t === "B") b++;
      }
    }
    expect(total).toBeGreaterThan(10);
    expect(a).toBe(0);
    expect(b / total).toBeLessThan(0.2);
  });
});

import { buildOutlook } from "../lib/analyst/outlook";
describe("outlook", () => {
  const now = Date.UTC(2026, 11, 1, 22, 5);
  const h1 = Array.from({ length: 8 }, (_, i) => ({ t: now - (8 - i) * 36e5 - 3e5, h: 3620, l: 3594, c: 3607 }));
  const base = { now, price: 3607, h1, trend: { daily: "down", h4: "down", h1: "range" }, trade: null, events: [] };
  it("waits inside the range and leans with the trend", () => {
    const o = buildOutlook(base);
    expect(o.next2h.action).toBe("WAIT");
    expect(o.today.action).toBe("WAIT · lean SHORT");
    expect(o.triggers[1].against).toBe(true); // BUY breakout fights a down trend
    expect(o.range).toEqual({ lo: 3594, hi: 3620 });
  });
  it("holds an open trade, but says wait right before a big event", () => {
    const trade = { id: 5, side: "short", horizon: "short", timeframe: "4h", stop: 3652, target: 3478 };
    expect(buildOutlook({ ...base, trade }).next2h.action).toBe("HOLD SHORT #5");
    expect(buildOutlook({ ...base, trade, events: [{ ts: now + 30 * 6e4, title: "NFP" }] }).next2h.action).toBe("WAIT");
  });
});
