import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu', '--no-sandbox', '--ignore-gpu-blocklist', '--enable-precise-memory-info'] });
const out = {};
for (const id of ['saltborn_cay', 'sleepers_isle', 'lone_palm', 'rumour_rock', 'crescent_bay']) {
  const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
  await page.addInitScript({ content: readFileSync('hooks.js', 'utf8') });
  page.goto(`http://localhost:5173/?island=${id}`, { waitUntil: 'commit' }).catch(() => {});
  await new Promise(r => setTimeout(r, 40000));
  await page.evaluate(() => window.__pf.reset()); await new Promise(r => setTimeout(r, 25000));
  const d = await page.evaluate(() => { const g = window.__pf.groups; const m = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; return { frames: g.length, tris: Math.round(m(g.map(x => x.tris || 0))), calls: Math.round(m(g.map(x => x.calls || 0))), inst: Math.round(m(g.map(x => x.inst || 0))), jsP50: g.map(x => x.js).sort((a, b) => a - b)[Math.floor(g.length / 2)], progs: window.__pf.gl.programs, texMB: Math.round(window.__pf.gl.texBytes / 1e6), heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1e6) }; });
  out[id] = d; console.log(id, JSON.stringify(d)); await page.close();
}
writeFileSync('islview.json', JSON.stringify(out, null, 1)); await browser.close();
