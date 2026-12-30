// Equal-Wick Breakout: signal + trade engine. Mirrors the Pine script bar for bar.
// bars = [[t,o,h,l,c,v],...] ascending.
import fs from 'node:fs';
import path from 'node:path';

export const EPS = 1e-7;   // same slack as tieEps in the Pine script
export const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
export const loadDaily = sym => JSON.parse(fs.readFileSync(path.join(HERE, 'data', sym + '.json'), 'utf-8'));
export const universe = () => JSON.parse(fs.readFileSync(path.join(HERE, 'data', '_universe.json'), 'utf-8')).filter(r => r.bars >= 300);

// Monday-start weeks, like TradingView's weekly bars.
export function toWeekly(d) {
  const out = []; let key = null;
  for (const b of d) {
    const day = Math.floor((b[0] + 19800) / 86400);          // IST day number
    const wk = Math.floor((day + 3) / 7);                     // 1970-01-01 = Thursday -> Monday-start week
    if (wk !== key) { out.push([b[0], b[1], b[2], b[3], b[4], b[5]]); key = wk; }
    else { const w = out[out.length - 1]; w[2] = Math.max(w[2], b[2]); w[3] = Math.min(w[3], b[3]); w[4] = b[4]; w[5] += b[5]; }
  }
  return out;
}

// Equal-wick candle, then the first later candle that CLOSES above its high.
export function signals(bars, tolPct = 10) {
  const n = bars.length, eq = new Uint8Array(n), brk = new Uint8Array(n);
  let refHigh = NaN, waiting = false;
  for (let i = 0; i < n; i++) {
    const [, o, h, l, c] = bars[i];
    const uw = h - Math.max(o, c), lw = Math.min(o, c) - l, ref = Math.max(uw, lw);
    const e = ref > 0 && Math.abs(uw - lw) <= ref * tolPct / 100 + EPS;
    if (e) { refHigh = h; waiting = true; eq[i] = 1; }
    if (waiting && !e && c > refHigh) { brk[i] = 1; waiting = false; }
  }
  return { eq, brk };
}

// Floor pivots from the previous period (period = 'M' month on daily, 'Y' year on weekly),
// built by hand from the chart's own bars (no request.security), same as the Pine script.
export function pivots(bars, period) {
  const n = bars.length, lv = new Array(n).fill(null);
  let key = null, cH = NaN, cL = NaN, pH = NaN, pL = NaN, pC = NaN;
  for (let i = 0; i < n; i++) {
    const dt = new Date((bars[i][0] + 19800) * 1000);
    const k = period === 'Y' ? dt.getUTCFullYear() : dt.getUTCFullYear() * 12 + dt.getUTCMonth();
    if (k !== key) {
      if (key !== null) { pH = cH; pL = cL; pC = bars[i - 1][4]; }
      cH = bars[i][2]; cL = bars[i][3]; key = k;
    } else { cH = Math.max(cH, bars[i][2]); cL = Math.min(cL, bars[i][3]); }
    if (!Number.isNaN(pH)) {
      const P = (pH + pL + pC) / 3, R = pH - pL;
      lv[i] = [P * 4 - (4 * pH - pL), P * 3 - (3 * pH - pL), P * 2 - (2 * pH - pL), P - R, 2 * P - pH, P,
               2 * P - pL, P + R, P * 2 + (pH - 2 * pL), P * 3 + (pH - 3 * pL), P * 4 + (pH - 4 * pL)];   // S5..S1,P,R1..R5
    }
  }
  return lv;
}

// One long trade entered at the close of bar e. Returns null when the setup is not tradable.
//  sl : 'prevLow' | 'pivot'
//  tp : 'trailR' (original: no target, stop to +1.5R at +2R, to +3.5R at +4R)
//       'pivot'  (exit at next pivot above entry)
//       'ladder' (pivot reached -> stop to entry, then to each pivot behind; no fixed exit)
//       number k (fixed k x R target)
//  minRR : skip pivot targets nearer than minRR x risk (take the next pivot up instead)
export function trade(bars, lv, e, o) {
  const entry = bars[e][4];
  let sl, L = lv ? lv[e] : null, ti = -1;
  if (o.sl === 'pivot' || o.tp === 'pivot' || o.tp === 'ladder') {
    if (!L) return null;
    ti = L.findIndex(x => x > entry * 1.0005);
  }
  if (o.sl === 'pivot') {
    let si = -1; for (let k = L.length - 1; k >= 0; k--) if (L[k] < entry * 0.9995) { si = k; break; }
    if (si < 0) return null; sl = L[si];
  } else { if (e < 1) return null; sl = bars[e - 1][3]; }
  if (!(sl < entry)) return null;
  const r = entry - sl;
  let tgt = Infinity;
  if (o.tp === 'pivot' || o.tp === 'ladder') {
    if (o.minRR) while (ti >= 0 && ti < L.length && L[ti] - entry < o.minRR * r) ti++;
    if (ti < 0 || ti >= L.length) return null;
    if (o.tp === 'pivot') tgt = L[ti];
  } else if (typeof o.tp === 'number') tgt = entry + o.tp * r;
  let stop = sl, maxP = bars[e][2], exit = NaN, x = -1, why = '';
  for (let j = e + 1; j < bars.length; j++) {
    const [, O, H, Lo, C] = bars[j];
    if (O <= stop + EPS) { exit = O; x = j; why = 'stop'; break; }
    if (Lo <= stop + EPS) { exit = stop; x = j; why = 'stop'; break; }
    if (O >= tgt - EPS) { exit = O; x = j; why = 'target'; break; }
    if (H >= tgt - EPS) { exit = tgt; x = j; why = 'target'; break; }
    maxP = Math.max(maxP, H);
    if (o.tp === 'trailR') {
      if (maxP >= entry + 4 * r - EPS) stop = Math.max(stop, entry + 3.5 * r);
      else if (maxP >= entry + 2 * r - EPS) stop = Math.max(stop, entry + 1.5 * r);
    } else if (o.tp === 'ladder') {
      while (ti < L.length && maxP >= L[ti] - EPS) { stop = Math.max(stop, ti > 0 && L[ti - 1] > entry ? L[ti - 1] : entry); ti++; }
    }
    if (o.maxHold && j - e >= o.maxHold) { exit = C; x = j; why = 'time'; break; }
  }
  if (x < 0) return { open: true, e };
  return { e, x, entry, exit, sl, r, why, tgt: Number.isFinite(tgt) ? tgt : null, hold: x - e };
}

// Walk a symbol: one position at a time, re-entry allowed on the next signal after an exit.
export function walk(bars, sig, lv, o) {
  const out = []; let free = 0, skipped = 0, open = 0;
  for (let i = 1; i < bars.length - 1; i++) {
    if (!sig[i] || i < free) continue;
    const t = trade(bars, lv, i, o);
    if (!t) { skipped++; continue; }
    if (t.open) { open++; break; }
    out.push(t); free = t.x + 1;
  }
  return { trades: out, skipped, open };
}

export const CAPITAL = 20000, COST = 0.0030;   // delivery round trip: STT 0.2% + stamp + exchange + DP charge
export function money(t) {
  const qty = Math.floor(CAPITAL / t.entry);
  if (qty < 1) return null;
  const gross = qty * (t.exit - t.entry), cost = qty * (t.entry + t.exit) / 2 * COST;
  return { qty, net: gross - cost, pct: (t.exit / t.entry - 1 - COST) * 100 };
}

export function stats(rows) {            // rows: [{net, pct, hold, date}]
  const n = rows.length; if (!n) return { n: 0 };
  const w = rows.filter(r => r.net > 0), l = rows.filter(r => r.net <= 0);
  const sum = a => a.reduce((s, v) => s + v, 0);
  const mean = sum(rows.map(r => r.pct)) / n;
  const sd = Math.sqrt(sum(rows.map(r => (r.pct - mean) ** 2)) / Math.max(1, n - 1));
  const gw = sum(w.map(r => r.net)), gl = -sum(l.map(r => r.net));
  let eq = 0, peak = 0, dd = 0;
  for (const r of [...rows].sort((a, b) => a.date - b.date)) { eq += r.net; peak = Math.max(peak, eq); dd = Math.max(dd, peak - eq); }
  return {
    n, win: 100 * w.length / n, avgW: w.length ? sum(w.map(r => r.pct)) / w.length : 0, avgL: l.length ? sum(l.map(r => r.pct)) / l.length : 0,
    mean, se: sd / Math.sqrt(n), perTrade: sum(rows.map(r => r.net)) / n, total: sum(rows.map(r => r.net)), pf: gl ? gw / gl : Infinity, dd,
    hold: sum(rows.map(r => r.hold)) / n,
  };
}
