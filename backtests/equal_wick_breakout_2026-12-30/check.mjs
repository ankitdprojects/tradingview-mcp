// Robustness checks for the Equal-Wick Breakout backtest.
import { loadDaily, universe, toWeekly, signals, pivots, trade, walk, money, stats } from './engine.mjs';

const uni = universe();
const TF = { D: { period: 'M', maxHold: 15 }, W: { period: 'Y', maxHold: 0 } };
const V = { A: { sl: 'prevLow', tp: 'trailR' }, B: { sl: 'pivot', tp: 'pivot' }, D: { sl: 'prevLow', tp: 'pivot' } };
const data = {};
for (const u of uni) { const d = loadDaily(u.sym); data[u.sym] = { D: d, W: toWeekly(d) }; }
const f = (v, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);
const line = st => st.n ? `n=${st.n} win ${st.win.toFixed(1)}% net ${f(st.mean)}% (±${st.se.toFixed(2)}) Rs${f(st.perTrade, 0)} PF ${st.pf.toFixed(2)} hold ${st.hold.toFixed(1)}` : 'n=0';

// deterministic PRNG
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Same breakout rule, but the reference candle is ANY candle picked at the same frequency (not an equal-wick one).
function randomRefSignals(bars, rate, rnd) {
  const n = bars.length, brk = new Uint8Array(n); let refHigh = NaN, waiting = false;
  for (let i = 0; i < n; i++) {
    const e = rnd() < rate;
    if (e) { refHigh = bars[i][2]; waiting = true; }
    if (waiting && !e && bars[i][4] > refHigh) { brk[i] = 1; waiting = false; }
  }
  return brk;
}

function run(tf, vk, { tol = 10, sigFn = null, filter = null, entryNextOpen = false } = {}) {
  const o = { ...V[vk], maxHold: TF[tf].maxHold }, rows = [];
  for (const u of uni) {
    let bars = data[u.sym][tf];
    const lv = pivots(bars, TF[tf].period);
    let brk = sigFn ? sigFn(bars) : signals(bars, tol).brk;
    if (entryNextOpen) {
      // enter at the NEXT candle's open: shift the signal one bar and treat that bar's open as the entry price
      const b2 = bars.map(b => b.slice()), s2 = new Uint8Array(bars.length);
      // emulate by a synthetic bar list where close of signal bar := next open (stop/level logic unchanged)
      for (let i = 0; i < bars.length - 1; i++) if (brk[i]) { b2[i][4] = bars[i + 1][1]; s2[i] = 1; }
      bars = b2; brk = s2;
    }
    const w = walk(bars, brk, lv, o);
    for (const t of w.trades) { const m = money(t); if (m) rows.push({ sym: u.sym, grp: u.grp, date: bars[t.x][0], entryT: bars[t.e][0], e: t.e, hold: t.hold, ...m }); }
  }
  return filter ? rows.filter(filter) : rows;
}

for (const tf of ['D', 'W']) {
  console.log(`\n================ ${tf} ================`);
  for (const vk of ['A', 'B', 'D']) {
    const rows = run(tf, vk);
    console.log(`\n-- variant ${vk} : ${line(stats(rows))}`);
    // by year of entry
    const yrs = {}; for (const r of rows) { const y = new Date(r.entryT * 1000).getUTCFullYear(); (yrs[y] ||= []).push(r); }
    console.log('  by year: ' + Object.keys(yrs).sort().map(y => { const s = stats(yrs[y]); return `${String(y).slice(2)}:${s.win.toFixed(0)}%/${f(s.mean, 1)}`; }).join('  '));
    const pos = Object.values(yrs).filter(a => stats(a).mean > 0).length;
    console.log(`  profitable years ${pos}/${Object.keys(yrs).length}`);
    console.log('  Nifty50   : ' + line(stats(rows.filter(r => r.grp === 'N50'))));
    console.log('  Next50    : ' + line(stats(rows.filter(r => r.grp === 'NEXT50'))));
    console.log('  since 2022: ' + line(stats(rows.filter(r => r.entryT >= Date.UTC(2022, 0, 1) / 1000))));
    for (const t of [5, 20]) console.log(`  tolerance ${t}% : ` + line(stats(run(tf, vk, { tol: t }))));
    console.log('  enter next open : ' + line(stats(run(tf, vk, { entryNextOpen: true }))));
    // random reference candle at the same frequency, 5 seeds
    const rate = tf === 'D' ? 0.066 : 0.060; const agg = [];
    for (let s = 1; s <= 5; s++) { const rnd = rng(s * 7919); agg.push(stats(run(tf, vk, { sigFn: b => randomRefSignals(b, rate, rnd) }))); }
    console.log('  RANDOM reference candle (5 runs): win ' + agg.map(a => a.win.toFixed(1)).join('/') + '%  net ' + agg.map(a => f(a.mean)).join('/') + '%  n≈' + Math.round(agg.reduce((a, x) => a + x.n, 0) / 5));
  }
}
