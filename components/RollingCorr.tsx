"use client";
import { useEffect, useRef } from "react";
import { createChart, LineSeries, type UTCTimestamp } from "lightweight-charts";
const COLORS = ["#b07d2b", "#2f6fec", "#8b5cf6", "#0a9b6a", "#e0484d"];
export default function RollingCorr({ series }: { series: { name: string; points: { t: number; r: number }[] }[] }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const ch = createChart(el.current, { autoSize: true, layout: { background: { color: "transparent" }, textColor: "#86868b", attributionLogo: true }, grid: { vertLines: { color: "#f1f1f4" }, horzLines: { color: "#f1f1f4" } }, rightPriceScale: { borderColor: "#e8e8ed" }, timeScale: { borderColor: "#e8e8ed" } });
    series.forEach((s, i) => {
      const l = ch.addSeries(LineSeries, { color: COLORS[i % 5], lineWidth: 2, priceLineVisible: false, title: s.name });
      l.setData(s.points.filter((p) => Number.isFinite(p.r)).map((p) => ({ time: Math.floor(p.t / 1000) as UTCTimestamp, value: p.r })));
      if (i === 0) l.createPriceLine({ price: 0, color: "#d1d1d6", lineWidth: 1, lineStyle: 2, axisLabelVisible: false, title: "" });
    });
    ch.timeScale().fitContent();
    return () => ch.remove();
  }, [series]);
  return <div ref={el} style={{ height: 240 }} />;
}
