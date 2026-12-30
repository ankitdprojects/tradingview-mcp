// Backtest grid: Equal-Wick Breakout on Nifty 100 stocks, daily + weekly.
import fs from 'node:fs';
import path from 'node:path';
import { HERE, loadDaily, universe, toWeekly, signals, pivots, trade, walk, money, stats } from './engine.mjs';

const uni = universe();
const TF = { D: { period: 'M', maxHold: 15 }, W: { period: 'Y', maxHold: 0 } };
const VARIANTS = [
  ['A original: stop = prev candle low, trail to +1.5R at 2R / +3.5R at 4R', { sl: 'prevLow', tp: 'trailR' }],
  ['B pivot: stop = pivot below, target = next pivot above', { sl: 'pivot', tp: 'pivot' }],
  ['C pivot ladder: stop = pivot below, trails pivot by pivot', { sl: 'pivot', tp: 'ladder' }],
  ['D stop = prev candle low, target = next pivot above', { sl: 'prevLow', tp: 'pivot' }],
  ['E stop = prev candle low, target = next pivot at least 1R away', { sl: 'prevLow', tp: 'pivot', minRR: 1 }],
  ['F pivot stop + pivot target at least 1R away', { sl: 'pivot', tp: 'pivot', minRR: 1 }],
  ['G stop = prev candle low, fixed 2R target', { sl: 'prevLow', tp: 2 }],
];
const tol = +(process.argv[2] || 10);
const cache = {};
for (const u of uni) {
  const d = loadDaily(u.sym); cache[u.sym] = { D: d, W: toWeekly(d) };
}
const f = (v, d = 1) => (v >= 0 ? '+' : '') + v.toFixed(d);
const out = { tol, universe: uni.length, results: [] };
const allTrades = [];
for (const tf of ['D', 'W']) {
  console.log(`\n===== ${tf === 'D' ? 'DAILY (max 15 trading days)' : 'WEEKLY (no time stop)'} | tolerance ${tol}% | ${uni.length} stocks =====`);
  let nEq = 0, nBrk = 0, nBars = 0;
  const prep = {};
  for (const u of uni) {
    const bars = cache[u.sym][tf], s = signals(bars, tol), lv = pivots(bars, TF[tf].period);
    prep[u.sym] = { bars, s, lv }; nBars += bars.length; nEq += s.eq.reduce((a, v) => a + v, 0); nBrk += s.brk.reduce((a, v) => a + v, 0);
  }
  console.log(`bars ${nBars} | equal-wick candles ${nEq} (${(100 * nEq / nBars).toFixed(1)}%) | breakout signals ${nBrk}`);
  console.log('variant | trades | win% | avgWin% | avgLoss% | W/L | net%/trade (±se) | Rs/trade | PF | maxDD Rs | hold | ANY-BAR entry: win% net%/trade');
  for (const [name, o0] of VARIANTS) {
    const o = { ...o0, maxHold: TF[tf].maxHold };
    const rows = [], base = []; let skipped = 0, open = 0, noQty = 0;
    const exits = { stop: 0, target: 0, time: 0 };
    for (const u of uni) {
      const { bars, s, lv } = prep[u.sym];
      const w = walk(bars, s.brk, lv, o); skipped += w.skipped; open += w.open;
      for (const t of w.trades) {
        const m = money(t); if (!m) { noQty++; continue; }
        exits[t.why]++;
        const row = { sym: u.sym, grp: u.grp, tf, variant: name[0], date: bars[t.x][0], entryDate: bars[t.e][0], hold: t.hold, why: t.why, entry: t.entry, exit: t.exit, sl: t.sl, tgt: t.tgt, ...m };
        rows.push(row); allTrades.push(row);
      }
      // baseline: the same exit rules entered on every bar (independent trades)
      for (let i = 30; i < bars.length - 1; i++) {
        const t = trade(bars, lv, i, o); if (!t || t.open) continue;
        const m = money(t); if (m) base.push({ ...m, hold: t.hold, date: bars[t.x][0] });
      }
    }
    const st = stats(rows), sb = stats(base);
    console.log(`${name[0]} | ${st.n} | ${st.win.toFixed(1)} | ${f(st.avgW, 2)} | ${f(st.avgL, 2)} | ${(st.avgW / -st.avgL).toFixed(2)} | ${f(st.mean, 2)} (±${st.se.toFixed(2)}) | ${f(st.perTrade, 0)} | ${st.pf.toFixed(2)} | ${st.dd.toFixed(0)} | ${st.hold.toFixed(1)} | ${sb.win.toFixed(1)} ${f(sb.mean, 2)} (n=${sb.n})  [exits stop ${exits.stop} target ${exits.target} time ${exits.time}; skipped ${skipped}, still open ${open}]`);
    out.results.push({ tf, variant: name, ...st, exits, skipped, open, baseline: { n: sb.n, win: sb.win, mean: sb.mean } });
  }
}
console.log('\nVariants:'); for (const [n] of VARIANTS) console.log('  ' + n);
fs.writeFileSync(path.join(HERE, `results_tol${tol}.json`), JSON.stringify(out, null, 1));
fs.writeFileSync(path.join(HERE, `trades_tol${tol}.json`), JSON.stringify(allTrades));
