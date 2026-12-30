// Download 15-minute candles for the Nifty 50 stocks from Upstox's public historical-candle
// endpoint (no login). One calendar month per request. Output: data15/<SYMBOL>.json = [[t,o,h,l,c,v],...]
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const dir = path.join(here, 'data15'); fs.mkdirSync(dir, { recursive: true });
const SYMS = 'ADANIENT ADANIPORTS APOLLOHOSP ASIANPAINT AXISBANK BAJAJ-AUTO BAJFINANCE BAJAJFINSV BEL BHARTIARTL CIPLA COALINDIA DRREDDY EICHERMOT ETERNAL GRASIM HCLTECH HDFCBANK HDFCLIFE HEROMOTOCO HINDALCO HINDUNILVR ICICIBANK INDUSINDBK INFY ITC JIOFIN JSWSTEEL KOTAKBANK LT M&M MARUTI NESTLEIND NTPC ONGC POWERGRID RELIANCE SBILIFE SBIN SHRIRAMFIN SUNPHARMA TATACONSUM TATASTEEL TCS TECHM TITAN TRENT ULTRACEMCO WIPRO INDIGO MAXHEALTH'.split(' ');
const FROM = [2024, 1], TO = [2026, 12];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async (url, raw = false) => {
  for (let a = 0; a < 6; a++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
      if (r.status === 429 || r.status >= 500) { await sleep(4000 * (a + 1)); continue; }
      if (r.status !== 200) return { status: r.status };
      return raw ? { status: 200, buf: Buffer.from(await r.arrayBuffer()) } : { status: 200, json: await r.json() };
    } catch { await sleep(2000 * (a + 1)); }
  }
  return { status: 0 };
};

// instrument master -> ISIN keys
const mfile = path.join(dir, '_master.json');
let keys;
if (fs.existsSync(mfile)) keys = JSON.parse(fs.readFileSync(mfile, 'utf-8'));
else {
  const m = await get('https://assets.upstox.com/market-quote/instruments/exchange/NSE.json.gz', true);
  if (m.status !== 200) { console.log('instrument master failed', m.status); process.exit(1); }
  const list = JSON.parse(zlib.gunzipSync(m.buf).toString('utf-8'));
  keys = {};
  for (const i of list) if (i.segment === 'NSE_EQ' && i.instrument_type === 'EQ' && SYMS.includes(i.trading_symbol)) keys[i.trading_symbol] = i.instrument_key;
  fs.writeFileSync(mfile, JSON.stringify(keys));
}
console.log('instrument keys', Object.keys(keys).length, 'of', SYMS.length, '| missing:', SYMS.filter(s => !keys[s]).join(' ') || 'none');

const months = [];
for (let y = FROM[0], m = FROM[1]; y < TO[0] || (y === TO[0] && m <= TO[1]); m === 12 ? (y++, m = 1) : m++) {
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate(), mm = String(m).padStart(2, '0');
  months.push([`${y}-${mm}-01`, `${y}-${mm}-${String(last).padStart(2, '0')}`]);
}
const jobs = Object.keys(keys).filter(s => !fs.existsSync(path.join(dir, s + '.json')));
let reqs = 0, fails = 0;
const one = async sym => {
  const rows = new Map();
  for (const [from, to] of months) {
    const r = await get(`https://api.upstox.com/v3/historical-candle/${encodeURIComponent(keys[sym])}/minutes/15/${to}/${from}`);
    reqs++;
    if (r.status !== 200 || !r.json?.data?.candles) { fails++; continue; }
    for (const c of r.json.data.candles) rows.set(Date.parse(c[0]) / 1000, [Date.parse(c[0]) / 1000, c[1], c[2], c[3], c[4], c[5]]);
    await sleep(350);
  }
  const out = [...rows.values()].sort((a, b) => a[0] - b[0]).filter(b => b[5] > 0 && b[2] >= b[3]);
  if (out.length) fs.writeFileSync(path.join(dir, sym + '.json'), JSON.stringify(out));
  return out.length;
};
// 3 symbols at a time -> about 8 requests a second at most, well inside the published limits
for (let i = 0; i < jobs.length; i += 3) {
  const n = await Promise.all(jobs.slice(i, i + 3).map(one));
  console.log(jobs.slice(i, i + 3).map((s, k) => `${s}:${n[k]}`).join(' '), '| requests', reqs, 'failed', fails);
}
const done = Object.keys(keys).filter(s => fs.existsSync(path.join(dir, s + '.json')));
let bars = 0, first = '9', lastD = '0';
for (const s of done) { const d = JSON.parse(fs.readFileSync(path.join(dir, s + '.json'), 'utf-8')); bars += d.length; const a = new Date((d[0][0] + 19800) * 1000).toISOString().slice(0, 10), b = new Date((d.at(-1)[0] + 19800) * 1000).toISOString().slice(0, 16); if (a < first) first = a; if (b > lastD) lastD = b; }
console.log('DONE symbols', done.length, 'bars', bars, 'from', first, 'to', lastD, 'failed requests', fails);
