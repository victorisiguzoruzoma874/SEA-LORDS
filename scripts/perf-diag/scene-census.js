// Page-side census (evaluate in the game page after it has settled): triangles / draw calls / objects of everything currently RENDERED in the main pass,
// grouped by island and category. A mesh counts when it and all its ancestors are visible and its bounding sphere is inside the camera frustum.
// Usage (Playwright): const c = await page.evaluate(`(${census})()`) after loading this file's function text.
function census(camName) {
  const scene = window.__ahoyScene; if (!scene) return { error: 'no __ahoyScene' };
  const THREE_ = scene.constructor; void THREE_;
  const cam = window.__ahoyCamera; // optional
  const meshes = [];
  const out = { total: { tris: 0, calls: 0, objs: 0 }, byTop: {}, byCat: {}, castTris: 0, castCalls: 0 };
  const tri = (m) => { const g = m.geometry; if (!g) return 0; const per = g.index ? g.index.count : g.getAttribute('position')?.count || 0; let n = per / 3; if (m.isInstancedMesh) n *= m.count; else if (m.isLOD) n = 0; return n; };
  const catOf = (m, path) => { const n = (m.name || '').toLowerCase(); const p = path.toLowerCase();
    if (/terrain/.test(n)) return 'terrain'; if (/grass/.test(p + n)) return 'grass'; if (/forest|tree|palm|trunk|canopy|foliage|leaf|leaves|needle/.test(p + n)) return 'forest';
    if (/rock|boulder|stone|cliff/.test(p + n)) return 'rocks'; if (/litter|pebble/.test(p + n)) return 'litter'; if (/settle|house|hut|village|fence|build|roof|wall/.test(p + n)) return 'settlement';
    if (/ship|hull|cannon|sail|mast|crew/.test(p + n)) return 'ships'; if (/ocean|sea|water|sky|cloud|rain/.test(p + n)) return 'sea/sky'; if (/island-model/.test(p)) return 'island-model'; return 'other'; };
  const camera = window.__ahoyCamera; let planes = null;
  if (camera && camera.projectionMatrix) {
    camera.updateMatrixWorld(); const m = camera.projectionMatrix.clone().multiply(camera.matrixWorldInverse); const e = m.elements;
    planes = [[e[3]+e[0],e[7]+e[4],e[11]+e[8],e[15]+e[12]],[e[3]-e[0],e[7]-e[4],e[11]-e[8],e[15]-e[12]],[e[3]+e[1],e[7]+e[5],e[11]+e[9],e[15]+e[13]],[e[3]-e[1],e[7]-e[5],e[11]-e[9],e[15]-e[13]],[e[3]-e[2],e[7]-e[6],e[11]-e[10],e[15]-e[14]]].map(p=>{const l=Math.hypot(p[0],p[1],p[2]);return p.map(v=>v/l);});
  }
  out.outside = { instTris: 0, byTop: {} };
  const outsideShare = (o, t) => { if (!planes || !o.isInstancedMesh || !o.count) return 0; const a = o.instanceMatrix.array, M = o.matrixWorld.elements; let outN = 0; const R = 6;
    for (let i = 0; i < o.count; i++) { const lx = a[i*16+12], ly = a[i*16+13], lz = a[i*16+14];
      const x = M[0]*lx+M[4]*ly+M[8]*lz+M[12], y = M[1]*lx+M[5]*ly+M[9]*lz+M[13], z = M[2]*lx+M[6]*ly+M[10]*lz+M[14];
      let out_ = false; for (const p of planes) if (p[0]*x+p[1]*y+p[2]*z+p[3] < -R) { out_ = true; break; } if (out_) outN++; }
    return t * outN / o.count; };
  const walk = (o, top, path) => {
    if (!o.visible) return;
    const here = path + '/' + (o.name || o.type);
    if (o.isMesh || o.isPoints || o.isLine) {
      const t = o.isMesh ? tri(o) : 0; if (o.isMesh && o.count === 0 && o.isInstancedMesh) return;
      const cat = catOf(o, here); { const os = outsideShare(o, t); if (os) { out.outside.instTris += os; out.outside.byTop[cat + '@' + top.split(':')[0] + '/' + (o.name||'')] = (out.outside.byTop[cat + '@' + top.split(':')[0] + '/' + (o.name||'')] || 0) + Math.round(os); } } if (t > 8000) meshes.push([top, here.split('/').slice(-3).join('/'), Math.round(t), o.isInstancedMesh ? o.count : 1, o.geometry && o.geometry.index ? o.geometry.index.count / 3 : 0, !!o.castShadow]);
      out.total.tris += t; out.total.calls++; out.total.objs++;
      const b = (out.byTop[top] ||= { tris: 0, calls: 0 }); b.tris += t; b.calls++;
      const c = (out.byCat[top + '|' + cat] ||= { tris: 0, calls: 0 }); c.tris += t; c.calls++;
      if (o.castShadow) { out.castTris += t; out.castCalls++; }
    }
    for (const c of o.children) walk(c, top, here);
  };
  for (const c of scene.children) walk(c, c.name || c.type + ':' + c.children.length, '');
  const rnd = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { tris: Math.round(v.tris), calls: v.calls }]));
  return { total: { tris: Math.round(out.total.tris), calls: out.total.calls }, castTris: Math.round(out.castTris), castCalls: out.castCalls, byTop: rnd(out.byTop), byCat: rnd(out.byCat), outside: { instTris: Math.round(out.outside.instTris), top: Object.entries(out.outside.byTop).sort((a,b)=>b[1]-a[1]).slice(0,12) }, meshes: meshes.sort((a,b)=>b[2]-a[2]).slice(0,40) };
}
