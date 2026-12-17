// Injected before any page script. Counts WebGL work and times rAF callbacks. Does not touch game code.
(() => {
  const pf = window.__pf = { on: false, groups: [], cur: null, long: 0, longMs: 0, heap: [], gl: { programs: 0, linkMs: 0, tex: 0, buf: 0, vao: 0, fbo: 0, rb: 0, texBytes: 0, bufBytes: 0 }, ws: { msgs: 0, bytes: 0, parseMs: 0 } };
  const c = pf.c = { calls: 0, tris: 0, lines: 0, pts: 0, inst: 0, glMs: 0, fbo: 0, prog: 0, tex: 0 };
  pf.reset = () => { pf.vp = {}; pf.progLog = []; pf.vaoLog = []; pf.shadowLog = []; pf.bufLog = []; pf.phases = []; lastPhase = '__none__'; pf.groups = []; pf.long = 0; pf.longMs = 0; pf.heap = []; pf.ws = { msgs: 0, bytes: 0, parseMs: 0 }; pf.on = true; };
  pf.stop = () => { pf.on = false; };
  const zero = () => { for (const k in c) c[k] = 0; };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => raf((t) => {
    if (!pf.cur || pf.cur.t !== t) { if (pf.cur && pf.on) pf.groups.push(pf.cur); pf.cur = { t, js: 0, cbs: 0, ...{ } }; zero(); }
    const s = performance.now(); try { fn(t); } finally { const d = performance.now() - s; pf.cur.js += d; pf.cur.cbs++; if (d > (pf.cur.big || 0)) pf.cur.big = d; Object.assign(pf.cur, { calls: c.calls, tris: c.tris, lines: c.lines, pts: c.pts, inst: c.inst, glMs: c.glMs, fbo: c.fbo, prog: c.prog, tex: c.tex }); }
  });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (pf.on) { pf.long++; pf.longMs += e.duration; } }).observe({ entryTypes: ['longtask'] }); } catch {}
  setInterval(() => { if (pf.on && performance.memory) pf.heap.push(performance.memory.usedJSHeapSize); }, 1000);
  let vp = '0x0'; pf.vp = {}; pf.progLog = []; pf.vaoLog = []; pf.shadowLog = []; pf.bufLog = []; pf.phases = []; let lastPhase = '__none__';
  const bump = (calls, t) => { if (!pf.on) return; const b = pf.vp[vp] || (pf.vp[vp] = { calls: 0, tris: 0 }); b.calls += calls; b.tris += t; };
  const tri = (mode, n) => { const before = c.tris; tri0(mode, n); bump(1, c.tris - before); };
  const tri0 = (mode, n) => { if (mode === 4) c.tris += n / 3; else if (mode === 5 || mode === 6) c.tris += Math.max(0, n - 2); else if (mode === 1 || mode === 2 || mode === 3) c.lines += n; else if (mode === 0) c.pts += n; };
  for (const P of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!P) continue; const p = P.prototype;
    const wrap = (name, f) => { const o = p[name]; if (!o) return; p[name] = function (...a) { const s = performance.now(); const r = o.apply(this, a); const d = performance.now() - s; f && f.call(this, a, d); return r; }; };
    wrap('drawElements', (a, d) => { c.calls++; c.glMs += d; tri(a[0], a[1]); });
    wrap('drawArrays', (a, d) => { c.calls++; c.glMs += d; tri(a[0], a[2]); });
    wrap('drawElementsInstanced', (a, d) => { c.calls++; c.glMs += d; c.inst += a[4]; tri(a[0], a[1] * a[4]); });
    wrap('drawArraysInstanced', (a, d) => { c.calls++; c.glMs += d; c.inst += a[3]; tri(a[0], a[2] * a[3]); });
    wrap('drawRangeElements', (a, d) => { c.calls++; c.glMs += d; tri(a[0], a[3]); });
    wrap('bindFramebuffer', () => { c.fbo++; });
    wrap('viewport', (a) => { vp = a[2] + 'x' + a[3]; });
    wrap('useProgram', () => { c.prog++; });
    wrap('createProgram', () => { pf.gl.programs++; });
    wrap('linkProgram', (a, d) => { pf.gl.linkMs += d; if (pf.on) pf.progLog.push(Math.round(performance.now())); });
    wrap('createTexture', () => { pf.gl.tex++; }); wrap('deleteTexture', () => { pf.gl.tex--; });
    wrap('createBuffer', () => { pf.gl.buf++; if (pf.on) pf.bufLog.push(Math.round(performance.now())); }); wrap('deleteBuffer', () => { pf.gl.buf--; });
    wrap('createVertexArray', () => { pf.gl.vao++; if (pf.on) pf.vaoLog.push(Math.round(performance.now())); }); wrap('createFramebuffer', () => { pf.gl.fbo++; }); wrap('createRenderbuffer', () => { pf.gl.rb++; });
    wrap('texImage2D', (a) => { const w = a[3], h = a[4]; if (pf.on && w === 2048 && h === 2048) pf.shadowLog.push(Math.round(performance.now())); if (typeof w === 'number' && typeof h === 'number') pf.gl.texBytes += w * h * 4; });
    wrap('texStorage2D', (a) => { if (pf.on && a[3] === 2048 && a[4] === 2048) pf.shadowLog.push(Math.round(performance.now())); pf.gl.texBytes += (a[3] || 0) * (a[4] || 0) * 4 * 1.33; });
    wrap('bufferData', (a) => { const d = a[1]; if (d && d.byteLength) pf.gl.bufBytes += d.byteLength; else if (typeof d === 'number') pf.gl.bufBytes += d; });
  }
  const WS0 = window.WebSocket; window.WebSocket = class extends WS0 { constructor(...a) { super(...a); window.__ws = this; this.addEventListener('message', (e) => { if (!pf.on) return; if (typeof e.data === 'string' && e.data.includes('"you"')) { try { const m = JSON.parse(e.data); if (m.you) { const ph = m.you.fight ? m.you.fight.phase : null; if (ph !== lastPhase) { lastPhase = ph; pf.phases.push([Math.round(performance.now()), ph]); } } } catch {} } pf.ws.msgs++; pf.ws.bytes += (e.data && e.data.length) || 0; }); } };
})();
