// Equal-Wick Breakout on 15-minute candles, Nifty 50 stocks. Same signal as the Pine script;
// pivots = previous day's floor pivots (the script's "Auto" on an intraday chart).
import fs from 'node:fs';
import path from 'node:path';
import { HERE, EPS, signals, stats, CAPITAL } from './engine.mjs';

const dir = path.join(HERE, 'data15');
const syms = fs.readdirSync(dir).filter(f => f.endsWith('.json') && !f.startsWith('_')).map(f => f.replace('.json', ''));
const COST_INTRADAY = 0.0010, COST_CARRY = 0.0030;
const dayOf = t => Math.floor((t + 19800) / 86400);

function prep(bars) {
  const n = bars.length, lv = new Array(n).fill(null), dayLast = new Int32Array(n);
  let key = null, cH = NaN, cL = NaN, pH = NaN, pL = NaN, pC = NaN;
  for (let i = 0; i < n; i++) {
    const k = dayOf(bars[i][0]);
    if (k !== key) { if (key !== null) { pH = cH; pL = cL; pC = bars[i - 1][4]; } cH = bars[i][2]; cL = bars[i][3]; key = k; }
    else { cH = Math.max(cH, bars[i][2]); cL = Math.min(cL, bars[i][3]); }
    if (!Number.isNaN(pH)) {
      const P = (pH + pL + pC) / 3, R = pH - pL;
      lv[i] = [P * 4 - (4 * pH - pL), P * 3 - (3 * pH - pL), P * 2 - (2 * pH - pL), P - R, 2 * P - pH, P, 2 * P - pL, P + R, P * 2 + (pH - 2 * pL), P * 3 + (pH - 3 * pL), P * 4 + (pH - 4 * pL)];
    }
  }
  for (let i = n - 1, last = n - 1; i >= 0; i--) { if (i < n - 1 && dayOf(bars[i][0]) !== dayOf(bars[i + 1][0])) last = i; dayLast[i] = last; }
  return { lv, dayLast };
}

// o.sl 'prevLow'|'pivot'; o.tp 'trailR'|'pivot'; o.carry = hold overnight (what the indicator draws today)
function trade(bars, lv, dayLast, e, o) {
  if (!o.carry && e === dayLast[e]) return null;                 // no entry on the day's last candle
  const entry = bars[e][4], L = lv[e]; let sl, ti = -1;
  if (o.sl === 'pivot' || o.tp === 'pivot') { if (!L) return null; ti = L.findIndex(x => x > entry * 1.0005); }
  if (o.sl === 'pivot') { let si = -1; for (let k = L.length - 1; k >= 0; k--) if (L[k] < entry * 0.9995) { si = k; break; } if (si < 0) return null; sl = L[si]; }
  else { if (e < 1) return null; sl = bars[e - 1][3]; }
  if (!(sl < entry)) return null;
  const r = entry - sl; let tgt = Infinity;
  if (o.tp === 'pivot') { if (ti < 0) return null; tgt = L[ti]; }
  let stop = sl, maxP = bars[e][2];
  const end = o.carry ? Math.min(bars.length - 1, e + 500) : dayLast[e];
  for (let j = e + 1; j <= end; j++) {
    const [, O, H, Lo, C] = bars[j];
    if (O <= stop + EPS) return { e, x: j, entry, exit: O, why: 'stop' };
    if (Lo <= stop + EPS) return { e, x: j, entry, exit: stop, why: 'stop' };
    if (O >= tgt - EPS) return { e, x: j, entry, exit: O, why: 'target' };
    if (H >= tgt - EPS) return { e, x: j, entry, exit: tgt, why: 'target' };
    maxP = Math.max(maxP, H);
    if (o.tp === 'trailR') {
      if (maxP >= entry + 4 * r - EPS) stop = Math.max(stop, entry + 3.5 * r);
      else if (maxP >= entry + 2 * r - EPS) stop = Math.max(stop, entry + 1.5 * r);
    }
    if (!o.carry && j === end) return { e, x: j, entry, exit: C, why: 'dayend' };
  }
  return null;                                                    // still open at the end of data
}
const money = (t, cost) => { const qty = Math.floor(CAPITAL / t.entry); if (qty < 1) return null; return { net: qty * (t.exit - t.entry) - qty * (t.entry + t.exit) / 2 * cost, pct: (t.exit / t.entry - 1 - cost) * 100 }; };
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function randomRef(bars, rate, rnd) { const n = bars.length, brk = new Uint8Array(n); let ref = NaN, w = false; for (let i = 0; i < n; i++) { const e = rnd() < rate; if (e) { ref = bars[i][2]; w = true; } if (w && !e && bars[i][4] > ref) { brk[i] = 1; w = false; } } return brk; }

const D = {}; let nBars = 0, nEq = 0, nBrk = 0, days = new Set();
for (const s of syms) {
  const bars = JSON.parse(fs.readFileSync(path.join(dir, s + '.json'), 'utf-8'));
  const sg = signals(bars, 10); D[s] = { bars, sg, ...prep(bars) };
  nBars += bars.length; nEq += sg.eq.reduce((a, v) => a + v, 0); nBrk += sg.brk.reduce((a, v) => a + v, 0);
  for (const b of bars) days.add(dayOf(b[0]));
}
const rate = nEq / nBars;
const first = Math.min(...syms.map(s => D[s].bars[0][0])), last = Math.max(...syms.map(s => D[s].bars.at(-1)[0]));
console.log(`15-minute | ${syms.length} stocks | ${nBars} candles | ${days.size} trading days | ${new Date((first + 19800) * 1000).toISOString().slice(0, 10)} to ${new Date((last + 19800) * 1000).toISOString().slice(0, 10)}`);
console.log(`equal-wick candles ${nEq} (${(100 * rate).toFixed(1)}%) | breakout signals ${nBrk}`);

function run(o, sigOf) {
  const cost = o.carry ? COST_CARRY : COST_INTRADAY, rows = [], ex = { stop: 0, target: 0, dayend: 0 };
  for (const s of syms) {
    const { bars, sg, lv, dayLast } = D[s], brk = sigOf ? sigOf(bars) : sg.brk; let free = 0;
    for (let i = 1; i < bars.length - 1; i++) {
      if (!brk[i] || i < free) continue;
      const t = trade(bars, lv, dayLast, i, o); if (!t) continue;
      free = t.x + 1; const m = money(t, cost); if (!m) continue;
      ex[t.why]++; rows.push({ ...m, hold: t.x - t.e, date: bars[t.x][0], entryT: bars[t.e][0], hr: new Date((bars[t.e][0] + 19800) * 1000).getUTCHours() });
    }
  }
  return { rows, ex };
}
function anyBar(o) {
  const cost = o.carry ? COST_CARRY : COST_INTRADAY, rows = [];
  for (const s of syms) { const { bars, lv, dayLast } = D[s]; for (let i = 30; i < bars.length - 1; i += 2) { const t = trade(bars, lv, dayLast, i, o); if (!t) continue; const m = money(t, cost); if (m) rows.push({ ...m, hold: t.x - t.e, date: bars[t.x][0] }); } }
  return stats(rows);
}
const f = (v, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);
const line = st => `trades ${st.n} | win ${st.win.toFixed(1)}% | avg win ${f(st.avgW)}% / avg loss ${f(st.avgL)}% | net ${f(st.mean, 3)}% (±${st.se.toFixed(3)}) = Rs ${f(st.perTrade, 1)} per trade | PF ${st.pf.toFixed(2)} | held ${st.hold.toFixed(1)} candles`;
const V = [
  ['B  pivot target + pivot stop, square off at day end', { sl: 'pivot', tp: 'pivot' }],
  ['D  pivot target + previous candle low stop, square off', { sl: 'prevLow', tp: 'pivot' }],
  ['A  original trailing stop, square off at day end', { sl: 'prevLow', tp: 'trailR' }],
  ['B* pivot target + pivot stop, carried overnight (as the indicator draws it now)', { sl: 'pivot', tp: 'pivot', carry: true }],
  ['A* original trailing stop, carried overnight', { sl: 'prevLow', tp: 'trailR', carry: true }],
];
const out = [];
for (const [name, o] of V) {
  const { rows, ex } = run(o), st = stats(rows), ab = anyBar(o);
  console.log(`\n${name}\n  ${line(st)}\n  exits: stop ${ex.stop}, target ${ex.target}, day end ${ex.dayend}`);
  const gross = rows.reduce((a, r) => a + r.pct, 0) / rows.length + (o.carry ? COST_CARRY : COST_INTRADAY) * 100;
  console.log(`  before costs: ${f(gross, 3)}% per trade`);
  const yrs = {}; for (const r of rows) (yrs[new Date(r.entryT * 1000).getUTCFullYear()] ||= []).push(r);
  console.log('  by year: ' + Object.keys(yrs).sort().map(y => { const s = stats(yrs[y]); return `${y}: ${s.win.toFixed(1)}% / Rs ${f(s.perTrade, 1)} (${s.n})`; }).join('   '));
  const hrs = {}; for (const r of rows) (hrs[r.hr] ||= []).push(r);
  console.log('  by entry hour: ' + Object.keys(hrs).sort((a, b) => a - b).map(h => { const s = stats(hrs[h]); return `${h}h ${s.win.toFixed(0)}%/${f(s.perTrade, 0)}`; }).join('  '));
  const rr = []; for (let k = 1; k <= 5; k++) { const rnd = rng(k * 7919); rr.push(stats(run(o, b => randomRef(b, rate, rnd)).rows)); }
  console.log(`  RANDOM reference candle (5 runs): win ${rr.map(a => a.win.toFixed(1)).join('/')}%  Rs ${rr.map(a => f(a.perTrade, 1)).join('/')}`);
  console.log(`  ANY candle entry, same exits: win ${ab.win.toFixed(1)}%  Rs ${f(ab.perTrade, 1)} per trade (n=${ab.n})`);
  out.push({ variant: name, ...st, exits: ex, gross, random: rr.map(a => ({ win: a.win, perTrade: a.perTrade })), anyBar: { win: ab.win, perTrade: ab.perTrade, n: ab.n } });
}
fs.writeFileSync(path.join(HERE, 'results_15m.json'), JSON.stringify({ stocks: syms.length, candles: nBars, days: days.size, results: out }, null, 1));
