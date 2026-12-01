"use client";
import { useEffect, useRef } from "react";
import { createChart, LineSeries, type UTCTimestamp } from "lightweight-charts";
const COLORS = ["#d6a84e", "#5b9cf0", "#a58cf0", "#2fbf8f", "#ef5a5f"];
export default function RollingCorr({ series }: { series: { name: string; points: { t: number; r: number }[] }[] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const ch = createChart(el.current, { autoSize: true, layout: { background: { color: "transparent" }, textColor: "#8b939e", attributionLogo: true }, grid: { vertLines: { color: "#161a1f" }, horzLines: { color: "#161a1f" } }, rightPriceScale: { borderColor: "#1f242b" }, timeScale: { borderColor: "#1f242b" } });
    series.forEach((s, i) => {
      const l = ch.addSeries(LineSeries, { color: COLORS[i % 5], lineWidth: 2, priceLineVisible: false, title: s.name });
      l.setData(s.points.filter((p) => Number.isFinite(p.r)).map((p) => ({ time: Math.floor(p.t / 1000) as UTCTimestamp, value: p.r })));
      if (i === 0) l.createPriceLine({ price: 0, color: "#3a4049", lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    });
    ch.timeScale().fitContent();
    return () => ch.remove();
  }, [series]);
  return <div ref={el} style={{ height: 240 }} />;
}
