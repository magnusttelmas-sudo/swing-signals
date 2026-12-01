// Tracks every recorded signal against subsequent price action (same pessimistic rules as the backtester).
import type { Bar } from "../types";

export interface LiveSignal {
  id: number; side: "long" | "short"; bar_ts: number; entry_low: number; entry_high: number;
  stop: number; target: number; valid_until: number; max_hold_until: number; status: string;
  filled_at: number | null; fill_price: number | null; timeframe: string;
}
export interface SignalUpdate {
  id: number; status: string; filled_at?: number; fill_price?: number; closed_at?: number; exit_price?: number; r_multiple?: number; note: string;
}

/** bars: ascending bars strictly after the signal bar closed (fine timeframe preferred). */
export function evaluateSignal(sig: LiveSignal, bars: Bar[], perSideCost = 0.25, now = Date.now()): SignalUpdate | null {
  const s = sig.side === "long" ? 1 : -1;
  let status = sig.status, filledAt = sig.filled_at, fill = sig.fill_price;
  for (const b of bars) {
    if (status === "pending") {
      if (b.t >= sig.valid_until) return { id: sig.id, status: "unfilled", closed_at: sig.valid_until, note: "Entry zone not reached in time" };
      // price ran to the stop before ever offering an entry → invalidated
      if (s > 0 ? b.l <= sig.stop && b.h < sig.entry_low : b.h >= sig.stop && b.l > sig.entry_high)
        return { id: sig.id, status: "invalidated", closed_at: b.t, note: "Stop level traded before entry" };
      if (b.l <= sig.entry_high && b.h >= sig.entry_low) {
        status = "open";
        filledAt = b.t;
        fill = Math.min(Math.max(b.o, sig.entry_low), sig.entry_high);
        // same-bar outcome check, pessimistic
        if (s > 0 ? b.l <= sig.stop : b.h >= sig.stop) return close(sig, b.t, sig.stop, "lost", filledAt, fill, s, perSideCost, "Stopped out in fill bar");
        if (s > 0 ? b.h >= sig.target : b.l <= sig.target) return close(sig, b.t, sig.target, "won", filledAt, fill, s, perSideCost, "Take-profit hit in fill bar");
        continue;
      }
      continue;
    }
    if (status === "open") {
      if (b.t >= sig.max_hold_until) return close(sig, b.t, b.o, "expired", filledAt!, fill!, s, perSideCost, "Time stop reached");
      if (s > 0 ? b.l <= sig.stop : b.h >= sig.stop) return close(sig, b.t, s > 0 ? Math.min(b.o, sig.stop) : Math.max(b.o, sig.stop), "lost", filledAt!, fill!, s, perSideCost, "Stop-loss hit");
      if (s > 0 ? b.h >= sig.target : b.l <= sig.target) return close(sig, b.t, sig.target, "won", filledAt!, fill!, s, perSideCost, "Take-profit hit");
    }
  }
  if (status === "pending" && now >= sig.valid_until) return { id: sig.id, status: "unfilled", closed_at: sig.valid_until, note: "Entry zone not reached in time" };
  if (status === "open" && sig.status === "pending") return { id: sig.id, status: "open", filled_at: filledAt!, fill_price: fill!, note: "Entry filled" };
  return null;
}

function close(sig: LiveSignal, t: number, px: number, status: string, filledAt: number, fill: number, s: number, cost: number, note: string): SignalUpdate {
  const risk = Math.abs(fill - sig.stop);
  const r = risk > 0 ? (s * (px - fill) - 2 * cost) / risk : 0;
  return { id: sig.id, status, filled_at: filledAt, fill_price: fill, closed_at: t, exit_price: px, r_multiple: r, note };
}
