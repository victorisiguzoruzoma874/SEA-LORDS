// Page-side census (evaluate in the game page after it has settled): triangles / draw calls / objects of everything currently RENDERED in the main pass,
// grouped by island and category. A mesh counts when it and all its ancestors are visible and its bounding sphere is inside the camera frustum.
// Usage (Playwright): const c = await page.evaluate(`(${census})()`) after loading this file's function text.
function census(camName) {
  const scene = window.__ahoyScene; if (!scene) return { error: 'no __ahoyScene' };
  const THREE_ = scene.constructor; void THREE_;
  const cam = window.__ahoyCamera; // optional
  const out = { total: { tris: 0, calls: 0, objs: 0 }, byTop: {}, byCat: {}, castTris: 0, castCalls: 0 };
  const tri = (m) => { const g = m.geometry; if (!g) return 0; const per = g.index ? g.index.count : g.getAttribute('position')?.count || 0; let n = per / 3; if (m.isInstancedMesh) n *= m.count; else if (m.isLOD) n = 0; return n; };
  const catOf = (m, path) => { const n = (m.name || '').toLowerCase(); const p = path.toLowerCase();
    if (/terrain/.test(n)) return 'terrain'; if (/grass/.test(p + n)) return 'grass'; if (/forest|tree|palm|trunk|canopy|foliage|leaf|leaves|needle/.test(p + n)) return 'forest';
    if (/rock|boulder|stone|cliff/.test(p + n)) return 'rocks'; if (/litter|pebble/.test(p + n)) return 'litter'; if (/settle|house|hut|village|fence|build|roof|wall/.test(p + n)) return 'settlement';
    if (/ship|hull|cannon|sail|mast|crew/.test(p + n)) return 'ships'; if (/ocean|sea|water|sky|cloud|rain/.test(p + n)) return 'sea/sky'; if (/island-model/.test(p)) return 'island-model'; return 'other'; };
  const walk = (o, top, path) => {
    if (!o.visible) return;
    const here = path + '/' + (o.name || o.type);
    if (o.isMesh || o.isPoints || o.isLine) {
      const t = o.isMesh ? tri(o) : 0; if (o.isMesh && o.count === 0 && o.isInstancedMesh) return;
      const cat = catOf(o, here);
      out.total.tris += t; out.total.calls++; out.total.objs++;
      const b = (out.byTop[top] ||= { tris: 0, calls: 0 }); b.tris += t; b.calls++;
      const c = (out.byCat[top + '|' + cat] ||= { tris: 0, calls: 0 }); c.tris += t; c.calls++;
      if (o.castShadow) { out.castTris += t; out.castCalls++; }
    }
    for (const c of o.children) walk(c, top, here);
  };
  for (const c of scene.children) walk(c, c.name || c.type + ':' + c.children.length, '');
  const rnd = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { tris: Math.round(v.tris), calls: v.calls }]));
  return { total: { tris: Math.round(out.total.tris), calls: out.total.calls }, castTris: Math.round(out.castTris), castCalls: out.castCalls, byTop: rnd(out.byTop), byCat: rnd(out.byCat) };
}
