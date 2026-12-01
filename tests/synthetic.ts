// TEST FIXTURE ONLY — synthetic random-walk bars for unit tests. Never written to the database.
import type { Bar } from "../lib/types";
import { rng } from "../lib/quant/stats";
export function synthBars(n: number, tfMin = 1440, seed = 7, drift = 0.0002, vol = 0.01): Bar[] {
  const r = rng(seed); const out: Bar[] = []; let p = 1500; let t = Date.UTC(2010, 0, 4);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  for (let i = 0; i < n; i++) {
    if (tfMin >= 1440) { while ([0, 6].includes(new Date(t).getUTCDay())) t += 864e5; }
    const o = p, c = o * Math.exp(drift + vol * gauss());
    const h = Math.max(o, c) * (1 + Math.abs(vol * 0.5 * gauss())), l = Math.min(o, c) * (1 - Math.abs(vol * 0.5 * gauss()));
    out.push({ t, o, h, l, c, v: null }); p = c * (1 + vol * 0.1 * gauss()); t += tfMin * 60000;
  }
  return out;
}
