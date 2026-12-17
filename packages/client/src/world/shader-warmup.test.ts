import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ShaderWarmup } from './shader-warmup';

function fake(opts: { async?: boolean; fail?: boolean } = {}) {
  const compiled: THREE.Object3D[] = [];
  const r = {
    toneMapping: THREE.NeutralToneMapping, info: { programs: [] as unknown[] },
    getRenderTarget: () => null,
    compile: (o: THREE.Object3D) => { compiled.push(o); },
    ...(opts.async === false ? {} : { compileAsync: (o: THREE.Object3D) => { compiled.push(o); return opts.fail ? Promise.reject(new Error('x')) : Promise.resolve(o); } }),
  };
  return { r: r as unknown as THREE.WebGLRenderer, compiled };
}
const world = () => {
  const scene = new THREE.Scene();
  const island = new THREE.Group();
  for (let i = 0; i < 6; i++) island.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  scene.add(island, new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
  return scene;
};
const run = async (w: ShaderWarmup, n: number) => { for (let i = 0; i < n; i++) { w.tick(); await Promise.resolve(); } };

describe('shader warm-up', () => {
  it('compiles every unit once, splitting big groups, and does not repeat unchanged ones', async () => {
    const { r, compiled } = fake(); const scene = world();
    const w = new ShaderWarmup(r, scene, () => new THREE.PerspectiveCamera());
    await run(w, 100);
    expect(compiled.length).toBe(7);          // 6 island children + 1 loose mesh
    await run(w, 100);
    expect(compiled.length).toBe(7);
    expect(w.stats.done).toBe(7); expect(w.stats.failed).toBe(0);
  });
  it('picks up objects added later', async () => {
    const { r, compiled } = fake(); const scene = world();
    const w = new ShaderWarmup(r, scene, () => new THREE.PerspectiveCamera());
    await run(w, 60);
    const extra = new THREE.Group(); extra.add(new THREE.Mesh()); scene.add(extra);
    await run(w, 60);
    expect(compiled).toContain(extra);
  });
  it('counts a failed compile without throwing, and falls back to compile() without compileAsync', async () => {
    const f = fake({ fail: true }); const w = new ShaderWarmup(f.r, world(), () => new THREE.PerspectiveCamera());
    await run(w, 60); await new Promise(r => setTimeout(r, 5));
    expect(w.stats.failed).toBeGreaterThan(0);
    const g = fake({ async: false }); const w2 = new ShaderWarmup(g.r, world(), () => new THREE.PerspectiveCamera());
    await run(w2, 60);
    expect(g.compiled.length).toBe(7);
  });
  it('recompiles after the tone-mapping context changes, and does nothing when disabled', async () => {
    const { r, compiled } = fake(); const w = new ShaderWarmup(r, world(), () => new THREE.PerspectiveCamera());
    await run(w, 60); const n = compiled.length;
    r.toneMapping = THREE.CustomToneMapping; await run(w, 60);
    expect(compiled.length).toBe(n * 2);
    w.enabled = false; r.toneMapping = THREE.LinearToneMapping; await run(w, 60);
    expect(compiled.length).toBe(n * 2);
  });

  /** A renderer that records nothing and whose compiles stay pending until `release()` (so units wait in the queue). */
  function pendingRenderer() {
    const waiting: Array<() => void> = [], compiled: THREE.Object3D[] = [];
    const r = { toneMapping: THREE.NeutralToneMapping, info: { programs: [] as unknown[] }, getRenderTarget: () => null,
      compileAsync: (o: THREE.Object3D) => { compiled.push(o); return new Promise<void>((res) => { waiting.push(res); }); } };
    return { r: r as unknown as THREE.WebGLRenderer, compiled, release: () => { for (const f of waiting.splice(0)) f(); } };
  }

  it('does not compile a unit that left the scene while it waited in the queue, and never recompiles the ones already done', async () => {
    const { r, compiled, release } = pendingRenderer(), scene = new THREE.Scene();
    const group = new THREE.Group(); for (let i = 0; i < 20; i++) group.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    scene.add(group);
    const w = new ShaderWarmup(r, scene, () => new THREE.PerspectiveCamera());
    w.tick();                                          // the scan queues 20 units; only 6 may be in flight, so 14 wait
    expect(compiled.length).toBe(6);
    const waitingOnes = group.children.slice(10);      // 10 of the waiting units vanish before their turn
    for (const g of waitingOnes) group.remove(g);
    for (let i = 0; i < 40; i++) { release(); await Promise.resolve(); w.tick(); await Promise.resolve(); }
    for (const g of waitingOnes) expect(compiled).not.toContain(g);
    expect(compiled.length).toBe(10);                  // the 6 in flight + the 4 still in the scene
    expect(w.stats.skipped).toBe(10);
    for (let i = 0; i < 60; i++) { release(); await Promise.resolve(); w.tick(); }
    expect(compiled.length).toBe(10);                  // nothing already compiled is compiled again
  });

  it('does not keep objects alive that were removed from the scene (the tracking table is weak)', async () => {
    // @ts-ignore node builtin: the client tsconfig carries no node types
    const v8 = await import('node:v8'); // @ts-ignore
    const vm = await import('node:vm');
    v8.setFlagsFromString('--expose-gc'); const gc = vm.runInNewContext('gc') as () => void;
    const { r, release, compiled } = pendingRenderer(), scene = new THREE.Scene();
    const w = new ShaderWarmup(r, scene, () => new THREE.PerspectiveCamera());
    let ship: THREE.Object3D | null = new THREE.Group(); ship.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()));
    scene.add(ship);
    for (let i = 0; i < 30; i++) { w.tick(); release(); await Promise.resolve(); }   // compiled, so the table has recorded it
    const ref = new WeakRef(ship); scene.remove(ship); ship = null; compiled.length = 0;   // the test's own record of compiles must not hold it either
    for (let i = 0; i < 30; i++) { w.tick(); release(); await Promise.resolve(); }   // later scans run without it
    for (let i = 0; i < 6; i++) { await new Promise((res) => setTimeout(res, 5)); gc(); }
    expect(ref.deref()).toBeUndefined();
  });
});
