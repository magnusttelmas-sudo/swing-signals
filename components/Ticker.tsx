"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

type Snap = { price: number | null; priceTs: number | null; changePct: number | null; dayHigh: number | null; dayLow: number | null; bias?: string | null; score?: number | null; updatedAt?: number; unread?: number };

export default function Ticker({ initial }: { initial: Snap | null }) {
  const [s, setS] = useState<Snap | null>(initial);
  useEffect(() => {
    const load = () => fetch("/api/market", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => j && setS(j)).catch(() => {});
    const id = setInterval(load, 30_000);
    const vis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", vis); };
  }, []);
  const age = s?.priceTs ? (Date.now() - s.priceTs) / 60000 : null;
  const state = age == null ? "off" : age < 6 ? "live" : "stale";
  const ch = s?.changePct ?? null;
  return (
    <>
      <div className="row" style={{ gap: 10 }}>
        <span className="gold" style={{ fontWeight: 700, letterSpacing: ".04em" }}>XAU/USD</span>
        <span className="num" style={{ fontSize: 16, fontWeight: 650 }}>{s?.price != null ? s.price.toFixed(2) : "—"}</span>
        {ch != null && <span className={`num ${ch >= 0 ? "up" : "down"}`}>{ch >= 0 ? "+" : ""}{ch.toFixed(2)}%</span>}
      </div>
      <span className="row hide-sm muted num" style={{ gap: 6 }}>H {s?.dayHigh?.toFixed(2) ?? "—"} · L {s?.dayLow?.toFixed(2) ?? "—"}</span>
      <span className="row" style={{ gap: 6 }} title={age != null ? `Last 1-min bar ${age.toFixed(0)} min old` : "No intraday feed yet"}>
        <span className={`dot ${state}`} />
        <span className="muted hide-sm">{state === "live" ? "Live (1-min)" : state === "stale" ? `Delayed ${Math.round(age!)}m` : "No feed"}</span>
      </span>
      {s?.bias && <span className={`chip ${s.bias === "bullish" ? "up" : s.bias === "bearish" ? "down" : ""} hide-sm`}>Outlook: {s.bias} {s.score != null ? `(${s.score > 0 ? "+" : ""}${s.score})` : ""}</span>}
      <span style={{ marginLeft: "auto" }} />
      <Link href="/alerts" className="chip">◈ {s?.unread ?? 0}</Link>
    </>
  );
}
