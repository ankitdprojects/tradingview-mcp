// Run the real Pine source through the openpinescript engine and check that the trades it draws
// are the trades the JS backtest engine took (same entry candle, exit candle, stop, exit reason).
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { HERE, loadDaily, toWeekly, signals, pivots, walk } from './engine.mjs';

const PINE = process.argv[2];
const SYMS = (process.argv[3] || 'RELIANCE,SBIN,TCS,TRENT').split(',');
const tmp = path.join(HERE, 'val'); fs.mkdirSync(tmp, { recursive: true });
const src = fs.readFileSync(PINE, 'utf-8');
// The engine does not know the chart timeframe, so the daily time stop is switched by hand here.
const mk = daily => { const p = path.join(tmp, daily ? 'd.pine' : 'w.pine'); fs.writeFileSync(p, src.replace('tfSec == 86400', daily ? 'true' : 'false')); return p; };
if (!src.includes('tfSec == 86400')) throw new Error('time-stop marker not found');
const pineD = mk(true), pineW = mk(false);

const MODES = {
  B: { t: 'Pivot point', s: 'Pivot point', o: { sl: 'pivot', tp: 'pivot' } },
  A: { t: 'R multiples (original trail)', s: 'Previous candle low', o: { sl: 'prevLow', tp: 'trailR' } },
  D: { t: 'Pivot point', s: 'Previous candle low', o: { sl: 'prevLow', tp: 'pivot' } },
};
let first = true, bad = 0, total = 0;
for (const sym of SYMS) for (const tf of ['D', 'W']) {
  const bars = tf === 'D' ? loadDaily(sym) : toWeekly(loadDaily(sym));
  const csv = path.join(tmp, `${sym}_${tf}.csv`);
  fs.writeFileSync(csv, 'time,open,high,low,close,volume\n' + bars.map(b => [new Date((b[0] + 19800) * 1000).toISOString().slice(0, 10), b[1], b[2], b[3], b[4], b[5]].join(',')).join('\n'));
  for (const [mk2, m] of Object.entries(MODES)) {
    const out = path.join(tmp, `${sym}_${tf}_${mk2}.csv`);
    const cmd = `npx --yes openpinescript "${tf === 'D' ? pineD : pineW}" --data "${csv}" --out-chart "${out}" --input "input_2=${m.t}" --input "input_3=${m.s}" --input "input_4=${tf === 'D' ? 'Monthly' : 'Yearly'}"`;
    try { execSync(cmd, { stdio: 'pipe', timeout: 240000 }); } catch (e) { console.log('ENGINE ERROR', sym, tf, mk2, String(e.stderr || e.stdout || e.message).slice(0, 800)); process.exit(1); }
    const lines = fs.readFileSync(out, 'utf-8').trim().split(/\r?\n/);
    const head = lines[0].split(',');
    if (first) { console.log('chart columns:', head.join(' | ')); first = false; }
    const col = name => head.findIndex(h => h.trim().toLowerCase() === name.toLowerCase());
    const cSL = col('Active / Trailed Stop Loss'), cSLx = col('SL Hit Exit'), cTP = col('Target Hit Exit'), cTm = col('Time Exit');
    if (cSL < 0 || cSLx < 0 || cTP < 0 || cTm < 0) { console.log('missing columns', { cSL, cSLx, cTP, cTm }); process.exit(1); }
    const rows = lines.slice(1).map(l => l.split(','));
    if (rows.length !== bars.length) console.log('row count differs', rows.length, bars.length);
    const on = v => v !== undefined && v !== '' && v !== 'NaN' && v !== 'null' && v !== 'false' && v !== '0' && v !== 'na';
    // Pine trades: the stop plot appears on the entry candle; an exit shape closes the trade.
    const pt = []; let cur = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const why = on(r[cSLx]) ? 'stop' : on(r[cTP]) ? 'target' : on(r[cTm]) ? 'time' : '';
      if (cur && why) { cur.x = i; cur.why = why; pt.push(cur); cur = null; }
      else if (!cur && on(r[cSL])) cur = { e: i, sl: +r[cSL] };
    }
    const lv = pivots(bars, tf === 'D' ? 'M' : 'Y');
    const jt = walk(bars, signals(bars, 10).brk, lv, { ...m.o, maxHold: tf === 'D' ? 15 : 0 }).trades;
    const key = t => `${t.e}>${t.x}:${t.why}`;
    const ps = new Set(pt.map(key)), js = new Set(jt.map(key));
    const onlyP = pt.filter(t => !js.has(key(t))), onlyJ = jt.filter(t => !ps.has(key(t)));
    const slDiff = pt.filter(t => { const j = jt.find(q => q.e === t.e); return j && Math.abs(j.sl - t.sl) > 0.01 * j.sl / 100; }).length;
    total += jt.length; bad += onlyP.length + onlyJ.length + slDiff;
    console.log(`${sym} ${tf} ${mk2}: pine ${pt.length} trades, js ${jt.length} | only pine ${onlyP.length}, only js ${onlyJ.length}, entry-stop differs ${slDiff}` + (onlyP.length || onlyJ.length ? `  e.g. pine ${onlyP.slice(0, 3).map(key)} js ${onlyJ.slice(0, 3).map(key)}` : ''));
  }
}
console.log(`\nTOTAL js trades ${total}, mismatches ${bad}`);
