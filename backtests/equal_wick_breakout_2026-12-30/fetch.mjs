// Download split-adjusted daily candles for liquid NSE stocks (Nifty 100 names) from Yahoo's
// public chart endpoint. No login. Output: data/<SYMBOL>.json = [[t,o,h,l,c,v],...]
import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'data');
fs.mkdirSync(dir, { recursive: true });

const N50 = 'ADANIENT ADANIPORTS APOLLOHOSP ASIANPAINT AXISBANK BAJAJ-AUTO BAJFINANCE BAJAJFINSV BEL BHARTIARTL CIPLA COALINDIA DRREDDY EICHERMOT ETERNAL GRASIM HCLTECH HDFCBANK HDFCLIFE HEROMOTOCO HINDALCO HINDUNILVR ICICIBANK INDUSINDBK INFY ITC JIOFIN JSWSTEEL KOTAKBANK LT M&M MARUTI NESTLEIND NTPC ONGC POWERGRID RELIANCE SBILIFE SBIN SHRIRAMFIN SUNPHARMA TATACONSUM TATASTEEL TCS TECHM TITAN TRENT ULTRACEMCO WIPRO INDIGO MAXHEALTH'.split(' ');
const NEXT50 = 'ABB ADANIGREEN ADANIPOWER AMBUJACEM BAJAJHLDNG BANKBARODA BPCL BRITANNIA BOSCHLTD CANBK CGPOWER CHOLAFIN DABUR DIVISLAB DLF DMART GAIL GODREJCP HAL HAVELLS HINDZINC ICICIGI ICICIPRULI INDHOTEL IOC IRFC JINDALSTEL JSWENERGY LICI LODHA LTIM MOTHERSON NAUKRI PFC PIDILITIND PNB RECLTD SHREECEM SIEMENS TATAPOWER TORNTPHARM TVSMOTOR UNITDSPR VBL VEDL ZYDUSLIFE'.split(' ');
const all = [...N50.map(s => [s, 'N50']), ...NEXT50.map(s => [s, 'NEXT50'])];

const p1 = Math.floor(Date.UTC(2012, 0, 1) / 1000), p2 = Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const report = [];
for (const [sym, grp] of all) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}.NS?period1=${p1}&period2=${p2}&interval=1d&events=split`;
  let ok = false;
  for (let attempt = 0; attempt < 3 && !ok; attempt++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (r.status !== 200) { if (r.status === 404) break; await sleep(1500); continue; }
      const j = await r.json();
      const res = j.chart?.result?.[0];
      const q = res?.indicators?.quote?.[0];
      if (!res?.timestamp || !q) break;
      const rows = [];
      for (let i = 0; i < res.timestamp.length; i++) {
        const o = q.open[i], h = q.high[i], l = q.low[i], c = q.close[i], v = q.volume[i];
        if (o == null || h == null || l == null || c == null) continue;
        if (!v) continue;                       // holiday / no-trade rows
        if (!(h >= l && h >= o && h >= c && l <= o && l <= c)) continue;
        rows.push([res.timestamp[i], +o.toFixed(4), +h.toFixed(4), +l.toFixed(4), +c.toFixed(4), v]);
      }
      fs.writeFileSync(path.join(dir, sym + '.json'), JSON.stringify(rows));
      // flag suspicious one-day jumps (possible unadjusted corporate action)
      let jumps = 0;
      for (let i = 1; i < rows.length; i++) { const ch = rows[i][4] / rows[i - 1][4] - 1; if (Math.abs(ch) > 0.30) jumps++; }
      report.push({ sym, grp, bars: rows.length, from: new Date(rows[0][0] * 1000).toISOString().slice(0, 10), to: new Date(rows.at(-1)[0] * 1000).toISOString().slice(0, 10), last: rows.at(-1)[4], jumps });
      ok = true;
    } catch (e) { await sleep(1500); }
  }
  if (!ok) report.push({ sym, grp, bars: 0 });
  await sleep(250);
}
fs.writeFileSync(path.join(dir, '_universe.json'), JSON.stringify(report, null, 1));
const good = report.filter(r => r.bars > 0);
console.log('downloaded', good.length, 'of', report.length, '| failed:', report.filter(r => !r.bars).map(r => r.sym).join(' ') || 'none');
console.log('bars total', good.reduce((a, r) => a + r.bars, 0), '| last dates', [...new Set(good.map(r => r.to))].join(','));
console.log('with >30% one-day jumps:', good.filter(r => r.jumps).map(r => `${r.sym}(${r.jumps})`).join(' ') || 'none');
console.log('short history (<1000 bars):', good.filter(r => r.bars < 1000).map(r => `${r.sym}(${r.bars})`).join(' ') || 'none');
console.log('price > 20000:', good.filter(r => r.last > 20000).map(r => `${r.sym}(${Math.round(r.last)})`).join(' ') || 'none');
