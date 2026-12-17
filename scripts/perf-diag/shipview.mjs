import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync } from 'node:fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-linux64/chrome-headless-shell';
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--in-process-gpu', '--no-sandbox', '--ignore-gpu-blocklist'] });
const out = {};
for (const [tag, base] of [['old', 'http://localhost:5174'], ['new', 'http://localhost:5173']]) {
  for (const cls of ['light_skiff', 'iron_frigate', 'sovereign']) {
    const page = await browser.newPage({ viewport: { width: 480, height: 300 } });
    await page.addInitScript({ content: readFileSync('hooks.js', 'utf8') });
    page.goto(`${base}/?ships=1&class=${cls}&design=classic&n=1&view=three`, { waitUntil: 'commit' }).catch(() => {});
    await new Promise(r => setTimeout(r, 35000));
    await page.evaluate(() => window.__pf.reset()); await new Promise(r => setTimeout(r, 20000));
    const d = await page.evaluate(() => { const g = window.__pf.groups; const tr = g.map(x => x.tris || 0), ca = g.map(x => x.calls || 0); const m = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0; return { frames: g.length, tris: Math.round(m(tr)), calls: Math.round(m(ca)), vp: window.__pf.vp }; });
    out[`${tag}/${cls}`] = d; console.log(tag, cls, d.frames, d.tris, d.calls, JSON.stringify(Object.entries(d.vp).slice(0, 3)));
    await page.close();
  }
}
writeFileSync('shipview2.json', JSON.stringify(out, null, 1)); await browser.close();
