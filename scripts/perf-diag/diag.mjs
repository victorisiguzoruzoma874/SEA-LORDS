import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
const [,, BASE, WSPORT, SCN, TICK, OUT, ...names] = process.argv;
const MEASURE = Number(process.env.MEASURE ?? 60), SETTLE = Number(process.env.SETTLE ?? 10);
const sc = (cls, dist, ang, extra = {}) => ({ cls, dist, ang, ...extra });
const ring = (n, d0, d1, classes) => Array.from({ length: n }, (_, i) => sc(classes[i % classes.length], d0 + (d1 - d0) * (i / Math.max(1, n - 1)), (360 / n) * i + 20));
const SCENARIOS = {
  stationary: { sail: 0, npcs: [] },
  sail_open: { sail: 4, npcs: [] },
  sail_turn: { sail: 4, npcs: [], steer: true },
  ships_5_far: { sail: 0, npcs: ring(5, 200, 320, ['coastal_cutter', 'storm_brig', 'iron_frigate', 'light_skiff', 'sovereign']) },
  ships_10_mixed: { sail: 0, npcs: ring(10, 160, 420, ['coastal_cutter', 'storm_brig', 'iron_frigate', 'light_skiff', 'sovereign']) },
  combat: { sail: 0, npcs: [sc('storm_brig', 95, 90), sc('iron_frigate', 120, 270), sc('coastal_cutter', 100, 180)], fire: true },
  bf_transition: { sail: 0, npcs: [sc('iron_frigate', 60, 90, { hullFrac: 0.5 })], bf: true, keepAlive: true, bfDelay: 25000, killAfter: 12, settle: 0, measure: 200, series: true },
  stationary_short: { sail: 0, npcs: [], measure: 12 },
  boardfight: { sail: 0, npcs: [sc('iron_frigate', 60, 90, { hullFrac: 0.5 })], bf: true, keepAlive: true, bfDelay: 4000 },
};
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu', '--no-sandbox', '--ignore-gpu-blocklist', '--enable-precise-memory-info', '--js-flags=--expose-gc'] });
const page = await browser.newPage({ viewport: { width: 640, height: 400 } });
page.setDefaultTimeout(180000);
const errs = []; page.on('pageerror', e => errs.push(String(e).slice(0, 200))); page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 200)); });
await page.addInitScript({ content: readFileSync(new URL('./hooks.js', import.meta.url), 'utf8') });
page.goto(`${BASE}/?server=ws://localhost:${WSPORT}`, { waitUntil: 'commit' }).catch(() => {});
const domClick = (t, i = 0) => page.evaluate(([t, i]) => { const bs = [...document.querySelectorAll('button')].filter(b => !b.disabled && b.textContent.trim().startsWith(t)); if (!bs[i]) return false; bs[i].click(); return true; }, [t, i]);
const until = async (fn, label, ms = 240000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { if (await fn()) return true; } catch {} await new Promise(r => setTimeout(r, 1500)); } console.log('TIMEOUT', label); return false; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
writeFileSync(SCN, JSON.stringify({ rev: 0, sail: 0, npcs: [] }));
await until(() => page.evaluate(() => { const e = [...document.querySelectorAll('a,button,span,div')].find(x => x.children.length === 0 && x.textContent.trim() === 'Skip tutorial'); if (!e) return false; e.click(); return true; }), 'skip', 15000);
for (const [t, i] of [['Pledge', 0], ['Join ', 0]]) await until(() => domClick(t, i), t);
await sleep(3000); await until(() => domClick('Launch'), 'Launch'); console.log('launched');
const cdp = await page.context().newCDPSession(page);
await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 1000 });
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2) : null; };
const mean = a => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) : null;
const short = u => (u || '').replace(/^.*\/(packages\/[^?]+).*$/, '$1').replace(/^.*node_modules\/(.*?)(\?.*)?$/, 'node_modules/$1').replace(/^https?:\/\/[^/]+\//, '');
const results = {}; let rev = 0;
for (const name of names) {
  const sc0 = SCENARIOS[name]; if (!sc0) { console.log('unknown', name); continue; }
  rev++; writeFileSync(SCN, JSON.stringify({ rev, ...sc0 }));
  console.log('scenario', name, new Date().toISOString());
  await sleep((sc0.settle ?? (rev === 1 ? Number(process.env.SETTLE0 ?? 90) : SETTLE)) * 1000);
  await page.evaluate(() => { window.gc?.(); window.__pf.reset(); });
  await cdp.send('Profiler.start');
  const heapOn = !!process.env.HEAP; if (heapOn) await cdp.send('HeapProfiler.startSampling', { samplingInterval: 2048, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true }).catch(() => {});
  const t0 = Date.now(); let k = 0;
  while (Date.now() - t0 < (sc0.measure ?? MEASURE) * 1000) {
    await sleep(1000); k++;
    if (sc0.steer && k % 4 === 0) await page.evaluate((k) => window.__ws?.send(JSON.stringify({ t: 'input', seq: 100000 + k, steer: (k / 4) % 2 ? 1 : -1, sail: 4 })), k).catch(() => {});
    if (sc0.fire && k % 2 === 0) await page.evaluate((k) => window.__ws?.send(JSON.stringify({ t: 'fire', side: k % 4 ? 'port' : 'starboard' })), k).catch(() => {});
  }
  const { profile } = await cdp.send('Profiler.stop');
  let heapAlloc = null;
  if (heapOn) {
    try {
      const { profile: hp } = await cdp.send('HeapProfiler.stopSampling'); const byFn = new Map(); let tot = 0;
      const walk = (n) => { const cf = n.callFrame; const key = (cf.functionName || '(anon)') + ' @' + (short(cf.url).split('/').pop() || '') + ':' + cf.lineNumber; byFn.set(key, (byFn.get(key) || 0) + n.selfSize); tot += n.selfSize; for (const c of n.children || []) walk(c); };
      walk(hp.head); heapAlloc = { totalMB: +(tot / 1e6).toFixed(2), all: Object.fromEntries([...byFn].filter(([, v]) => v >= 512).map(([k, v]) => [k, Math.round(v / 1024 * 10) / 10])), topFns: [...byFn].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => [k, Math.round(v / 1024)]) };
    } catch (e) { heapAlloc = { error: String(e) }; }
  }
  const census = await page.evaluate(`(${readFileSync('/workspaces/SEA-LORDS/scripts/perf-diag/scene-census.js','utf8').replace(/^[\s\S]*?function census/, 'function census')})()`).catch((e) => ({ error: String(e) }));
  const waves = await page.evaluate(() => (window.__ahoyWaves ? { ...window.__ahoyWaves, islands: window.__ahoyIslands ? { ...window.__ahoyIslands } : null } : null)).catch(() => null);
  const d = await page.evaluate(() => { const pf = window.__pf; pf.stop(); const g = pf.groups; return { g: g.map(x => [x.t, x.js, x.big || 0, x.calls || 0, x.tris || 0, x.inst || 0, x.glMs || 0, x.fbo || 0, x.prog || 0, x.cbs]), long: pf.long, longMs: pf.longMs, heap: pf.heap, gl: pf.gl, ws: pf.ws, vp: pf.vp, vaoLog: pf.vaoLog, shadowLog: pf.shadowLog, bufLog: pf.bufLog, progLog: pf.progLog, phases: pf.phases, links: pf.progLog.length, dpr: devicePixelRatio, canvas: (() => { const c = document.querySelector('#world canvas'); return c && [c.width, c.height]; })() }; });
  // sample-based breakdown
  const nodes = new Map(profile.nodes.map(n => [n.id, n])); const self = new Map(); let total = 0;
  profile.samples.forEach((id, i) => { const dt = (profile.timeDeltas[i] || 0) / 1000; total += dt; self.set(id, (self.get(id) || 0) + dt); });
  const byFn = new Map(), byFile = new Map(); let idle = 0, gc = 0, prog = 0;
  for (const [id, ms] of self) { const cf = nodes.get(id).callFrame; const fn = cf.functionName || '(anon)'; if (fn === '(idle)') { idle += ms; continue; } if (fn === '(garbage collector)') gc += ms; if (fn === '(program)') prog += ms;
    const f = short(cf.url) || fn; byFile.set(f, (byFile.get(f) || 0) + ms); const key = fn + ' @' + (short(cf.url).split('/').pop() || '') + ':' + cf.lineNumber; byFn.set(key, (byFn.get(key) || 0) + ms); }
  const busy = total - idle; const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, +v.toFixed(0), +(100 * v / Math.max(1, busy)).toFixed(1)]);
  const gs = d.g; const dts = gs.slice(1).map((x, i) => x[0] - gs[i][0]); const js = gs.map(x => x[1]);
  const elapsed = gs.length > 1 ? (gs[gs.length - 1][0] - gs[0][0]) / 1000 : 0;
  results[name] = { frames: gs.length, elapsedSec: +elapsed.toFixed(1), fps: +(gs.length / Math.max(1, elapsed)).toFixed(2),
    frameDt: { mean: mean(dts), p50: pct(dts, .5), p95: pct(dts, .95), p99: pct(dts, .99), max: pct(dts, 1) },
    jsMs: { mean: mean(js), p50: pct(js, .5), p95: pct(js, .95), p99: pct(js, .99), max: pct(js, 1) },
    glSubmitMs: { mean: mean(gs.map(x => x[6])), p95: pct(gs.map(x => x[6]), .95) },
    drawCalls: { mean: mean(gs.map(x => x[3])), p95: pct(gs.map(x => x[3]), .95), max: pct(gs.map(x => x[3]), 1) },
    tris: { mean: Math.round(mean(gs.map(x => x[4])) || 0), p95: Math.round(pct(gs.map(x => x[4]), .95) || 0) }, instances: mean(gs.map(x => x[5])),
    fboBindsPerFrame: mean(gs.map(x => x[7])), progSwitchesPerFrame: mean(gs.map(x => x[8])),
    longTasks: d.long, longTaskMs: +d.longMs.toFixed(0), heapMB: d.heap.length ? [+(d.heap[0] / 1e6).toFixed(1), +(d.heap[d.heap.length - 1] / 1e6).toFixed(1), +(Math.max(...d.heap) / 1e6).toFixed(1)] : null,
    series: sc0.series ? { frames: gs.map(x => [Math.round(x[0]), +x[1].toFixed(1), x[3], x[4]]), vaoLog: d.vaoLog, shadowLog: d.shadowLog, bufLog: d.bufLog, progLog: d.progLog, phases: d.phases } : undefined,
    glTotals: d.gl, byViewport: Object.entries(d.vp).sort((a, b) => b[1].tris - a[1].tris).slice(0, 8).map(([k, v]) => [k, Math.round(v.calls / Math.max(1, gs.length)), Math.round(v.tris / Math.max(1, gs.length))]), programLinksInWindow: d.links, ws: d.ws, canvas: d.canvas,
    heapAlloc, waves, census,
    cpuProfile: { totalMs: +total.toFixed(0), idleMs: +idle.toFixed(0), busyMs: +busy.toFixed(0), gcMs: +gc.toFixed(0), programMs: +prog.toFixed(0), topFiles: top(byFile, 14), topFns: top(byFn, 22) },
    server: (() => { for (let i = 0; i < 20; i++) { try { return JSON.parse(readFileSync(TICK, 'utf8')); } catch { /* mid-write: retry */ } } return null; })() };
  console.log(name, JSON.stringify({ fps: results[name].fps, js: results[name].jsMs, calls: results[name].drawCalls.mean, tris: results[name].tris.mean, srv: results[name].server?.step }));
  writeFileSync(OUT, JSON.stringify({ errs: errs.slice(0, 10), results }, null, 1));
}
await browser.close(); console.log('done');
