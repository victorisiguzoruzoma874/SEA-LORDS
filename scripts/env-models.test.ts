// The Blender-made environment (tools/blender/make_island.py, make_trees.py) against the game's rules:
// island models must have the SAME ground as groundY(), tree and building models must fit the shared layout, and the
// game must fall back to its code-built shapes when a file or a model is missing.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ISLANDS, groundY, islandLayout } from '@ahoy/shared';
import type { Quality } from '../packages/client/src/state/store';
import { TERRAIN_STEP, applyIslandModel, buildTerrain, islandModelFits, islandModelUrls } from '../packages/client/src/world/islands';
import { MODEL_PALM_LEAN, buildForest, forestPlan, treeTier, treeVariant } from '../packages/client/src/world/forest';
import { parseTreeModels, type TreeModels } from '../packages/client/src/world/env-models';
import { Mesher } from '../packages/client/src/world/mesher';

const PUB = resolve(__dirname, '../packages/client/public');
const Q: Quality[] = ['low', 'medium', 'high'];
const FLOOR = -3.5;

async function load(rel: string): Promise<THREE.Group> {
  const b = readFileSync(resolve(PUB, rel.replace(/^\//, '')));
  const gltf = await new GLTFLoader().parseAsync(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, '');
  return gltf.scene;
}
const tris = (g: THREE.BufferGeometry): number => (g.getIndex() ? g.getIndex()!.count : g.getAttribute('position').count) / 3;
const meshes = (root: THREE.Object3D): THREE.Mesh[] => { const out: THREE.Mesh[] = []; root.traverse(o => { if (o instanceof THREE.Mesh) out.push(o); }); return out; };

// ───────── Islands ─────────

// Since the landscape overhaul (Update 04) the islands are drawn by the game's own terrain (grass, ground detail and
// shading live there); island models are optional. Any model that IS published must still match the game ground.
const PUBLISHED = ISLANDS.flatMap(d => Q.map(q => [d.id, q, d] as const)).filter(([, q, d]) => existsSync(resolve(PUB, islandModelUrls(d.id, q)[0].slice(1))));

describe('island models', () => {
  it('islands without a published model use the procedural terrain built from groundY()', () => {
    for (const def of ISLANDS) {
      const g = buildTerrain(def, TERRAIN_STEP.low);
      expect(g.getAttribute('position').count, def.id).toBeGreaterThan(100);
      g.dispose();
    }
  });
  it.skipIf(PUBLISHED.length === 0).each(PUBLISHED.length ? PUBLISHED : [['none', 'low', ISLANDS[0]] as const])('%s %s: the model ground is the game ground', async (_id, q, def) => {
    const url = islandModelUrls(def.id, q)[0];
    expect(existsSync(resolve(PUB, url.slice(1)))).toBe(true);
    const scene = await load(url);
    scene.updateMatrixWorld(true);
    const all = meshes(scene);
    expect(all.map(m => m.name).sort()).toEqual(expect.arrayContaining(['Terrain']));
    for (const m of all) expect(['Terrain', 'Rocks', 'Decor']).toContain(m.name);
    const terrain = all.find(m => m.name === 'Terrain')!;
    const pos = terrain.geometry.getAttribute('position');
    expect(terrain.geometry.getAttribute('color')).toBeDefined();
    // Every terrain vertex sits on groundY() (clamped at the same floor as buildTerrain) to within 2 mm.
    const v = new THREE.Vector3();
    let worst = 0;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(terrain.matrixWorld);
      worst = Math.max(worst, Math.abs(v.y - Math.max(FLOOR, groundY(def.x + v.x, def.z + v.z))));
    }
    expect(worst).toBeLessThan(0.002);
    // Same grid as the procedural terrain: the same number of triangles.
    const proc = buildTerrain(def, TERRAIN_STEP[q]);
    expect(tris(terrain.geometry)).toBe(tris(proc));
    // Boulders, stones and tufts stay on the island, above the seabed floor, and the whole model stays within budget.
    const box = new THREE.Box3();
    for (const m of all) if (m.name !== 'Terrain') box.expandByObject(m);
    if (!box.isEmpty()) {
      expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.z), Math.abs(box.max.z))).toBeLessThan(def.radius * 1.3);
      expect(box.min.y).toBeGreaterThan(-1.5);
      expect(box.max.y).toBeLessThan(def.peak * 1.25 + 3);
    }
    const total = all.reduce((a, m) => a + tris(m.geometry), 0);
    expect(total).toBeLessThanOrEqual((tris(proc) + 16 * 36) * 2);
    proc.dispose();
  });

  it.skipIf(PUBLISHED.length === 0)('takes the island materials (wetness) and hides the procedural terrain and boulders', async () => {
    const scene = await load(islandModelUrls('saltborn_cay', 'medium')[0]);
    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true }), decorMat = new THREE.MeshStandardMaterial({ vertexColors: true });
    const view = { terrain: new THREE.Mesh(), extras: [new THREE.Object3D()], group: new THREE.Group(), terrainMat, decorMat, model: undefined as THREE.Object3D | undefined };
    applyIslandModel(view, scene);
    expect(view.terrain.visible).toBe(false);
    expect(view.extras[0].visible).toBe(false);
    expect(view.model).toBe(scene);
    expect(view.group.children).toContain(scene);
    for (const m of meshes(scene)) expect(m.material).toBe(m.name === 'Terrain' ? terrainMat : decorMat);
  });

  it('refuses a model whose ground is not the game ground (so trees never float over a stale export)', () => {
    const def = ISLANDS[0];
    const terrain = new THREE.Mesh(buildTerrain(def, TERRAIN_STEP.low));
    terrain.name = 'Terrain';
    const scene = new THREE.Group(); scene.add(terrain);
    expect(islandModelFits(def, scene)).toBe(true);
    terrain.position.y = -1;
    expect(islandModelFits(def, scene)).toBe(false);
    expect(islandModelFits(def, new THREE.Group())).toBe(false);
  });

  it('asks for the quality file first, then the plain one', () => {
    expect(islandModelUrls('lone_palm', 'low')).toEqual(['/models/islands/lone_palm.low.glb', '/models/islands/lone_palm.glb']);
  });
});

// ───────── Trees ─────────

describe('tree models', () => {
  let models: TreeModels;
  const get = async (): Promise<TreeModels> => (models ??= parseTreeModels(await load('/models/trees/trees.glb')));

  it('has variants of every kind in both tiers, 1 unit tall, standing on the origin', async () => {
    const m = await get();
    for (const tier of ['full', 'mid', 'low'] as const) for (const kind of ['palm', 'broadleaf', 'pine', 'bush'] as const) {
      expect(m[tier][kind].length).toBeGreaterThanOrEqual(2);
      for (const model of m[tier][kind]) {
        const box = new THREE.Box3().setFromBufferAttribute(model.trunk.getAttribute('position') as THREE.BufferAttribute)
          .union(new THREE.Box3().setFromBufferAttribute(model.leaves.getAttribute('position') as THREE.BufferAttribute));
        expect(box.min.y).toBeGreaterThan(-0.02);
        expect(box.min.y).toBeLessThan(0.03);
        expect(box.max.y).toBeLessThanOrEqual(1.02);
        expect(box.max.y).toBeGreaterThan(kind === 'bush' ? 0.35 : 0.9);   // a bush of height h stands about 0.4 - 0.6 h tall
        expect(model.leaves.getAttribute('color')).toBeDefined();
        // The trunk foot is centred on the origin and stays near the server's solid trunk radius (0.28 - 0.4 m at 5.5 - 12 m).
        const tp = model.trunk.getAttribute('position');
        let foot = 0;
        for (let i = 0; i < tp.count; i++) if (tp.getY(i) < 0.03) foot = Math.max(foot, Math.hypot(tp.getX(i), tp.getZ(i)));
        if (kind !== 'bush') { expect(foot).toBeGreaterThan(0.03); expect(foot).toBeLessThan(0.09); }
      }
    }
    for (const kind of ['palm', 'broadleaf', 'pine', 'bush'] as const) m.low[kind].forEach((lo, i) => {
      expect(lo.triangles).toBeLessThanOrEqual(m.mid[kind][i].triangles);
      expect(m.mid[kind][i].triangles).toBeLessThan(m.full[kind][i].triangles);
    });
  });

  it.each(ISLANDS.map(i => [i.id, i] as const))('%s: every tree keeps its place, height and kind', async (_id, def) => {
    const m = await get();
    for (const q of Q) {
      const f = buildForest(def, q, undefined, m);
      const all = forestPlan(def, q);
      const plan = all.filter(t => !t.dead);   // dead trees (Whisper Steps) are drawn by haunted-view.ts
      expect(f.usesModels).toBe(true);
      expect(f.instances).toBe(all.length);
      const im: THREE.InstancedMesh[] = [];   // the trees sit under the forest's near / far groups
      f.group.traverse(c => { if (c instanceof THREE.InstancedMesh) im.push(c); });
      expect(im.reduce((a, x) => a + x.count, 0)).toBe(plan.length * 2);    // a trunk and a leaf mesh per tree
      // Each instance: at its tree's spot (0.1 m into the ground), scaled uniformly by the tree's height.
      // (the instance matrix is float32: look the tree up by its 0.1 m cell and its neighbours)
      const cell = (v: number): number => Math.round(v * 10);
      const byCell = new Map<string, typeof plan>();
      for (const t of plan) { const k = `${cell(t.x - def.x)},${cell(t.z - def.z)}`; byCell.set(k, [...(byCell.get(k) ?? []), t]); }
      const find = (x: number, z: number) => {
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          for (const t of byCell.get(`${cell(x) + dx},${cell(z) + dz}`) ?? []) if (Math.hypot(t.x - def.x - x, t.z - def.z - z) < 1e-3) return t;
        }
        return undefined;
      };
      const m4 = new THREE.Matrix4(), p = new THREE.Vector3(), r = new THREE.Quaternion(), s = new THREE.Vector3();
      let seen = 0;
      for (const x of im) for (let i = 0; i < x.count; i++) {
        x.getMatrixAt(i, m4); m4.decompose(p, r, s);
        const t = find(p.x, p.z)!;
        expect(t).toBeDefined();
        expect(p.y).toBeCloseTo(t.y - 0.1, 4);
        expect(s.x).toBeCloseTo(t.h * (t.w ?? 1), 4); expect(s.y).toBeCloseTo(t.h, 4); expect(s.z).toBeCloseTo(t.h * (t.w ?? 1), 4);
        seen++;
      }
      expect(seen).toBe(plan.length * 2);
      // Budget: no more than three times the triangles of the code-built forest at the same quality.
      const shapes = buildForest(def, q, undefined, null);
      expect(shapes.usesModels).toBe(false);
      expect(f.triangles).toBeLessThanOrEqual(shapes.triangles * 3);
      expect(f.materials.length).toBe(shapes.materials.length);
      f.dispose(); shapes.dispose();
    }
  });

  it('picks a stable variant per tree and uses every variant', () => {
    const trees = islandLayout(ISLANDS[0]).trees;
    const used = new Set(trees.map(t => treeVariant(t, 3)));
    expect([...used].sort()).toEqual([0, 1, 2]);
    for (const t of trees.slice(0, 50)) { expect(treeVariant(t, 3)).toBe(treeVariant({ x: t.x, z: t.z }, 3)); expect(treeVariant(t, 1)).toBe(0); }
    expect(treeTier('low')).toBe('low'); expect(treeTier('medium')).toBe('mid'); expect(treeTier('high')).toBe('full');
    expect(MODEL_PALM_LEAN).toBeLessThan(1);
  });

  it('falls back to the code-built shapes without models, or when a kind it needs is missing', async () => {
    const m = await get();
    const def = ISLANDS[0];
    expect(buildForest(def, 'medium', undefined, null).usesModels).toBe(false);
    expect(buildForest(def, 'medium').usesModels).toBe(false);              // nothing loaded in Node: shapes
    const noPalm: TreeModels = { full: m.full, mid: { ...m.mid, palm: [] }, low: m.low };
    const f = buildForest(def, 'medium', undefined, noPalm);
    expect(f.usesModels).toBe(false);
    expect(f.instances).toBe(forestPlan(def, 'medium').length);
    expect(parseTreeModels(new THREE.Group()).full.palm).toEqual([]);
  });
});

describe('mesher', () => {
  it('Mesher.addTriangles applies scale, the local frame and the tint', () => {
    const me = new Mesher();
    me.base(10, 2, -5, Math.PI / 2);
    me.addTriangles([1, 0, 0, 0, 1, 0, 0, 0, 1], [1, 1, 1, 0.5, 0.5, 0.5, 1, 0, 0], 2, 3, 4, { r: 0.5, g: 1, b: 0.25 });
    expect(me.triangles).toBe(1);
    // local +X → world -Z at yaw 90°, local +Z → world +X
    expect(me.pos[0]).toBeCloseTo(10); expect(me.pos[1]).toBeCloseTo(2); expect(me.pos[2]).toBeCloseTo(-7);
    expect(me.pos[3]).toBeCloseTo(10); expect(me.pos[4]).toBeCloseTo(5); expect(me.pos[5]).toBeCloseTo(-5);
    expect(me.pos[6]).toBeCloseTo(14); expect(me.pos[7]).toBeCloseTo(2); expect(me.pos[8]).toBeCloseTo(-5);
    expect(me.col.slice(0, 3)).toEqual([0.5, 1, 0.25]);
    expect(me.col.slice(6, 9)).toEqual([0.5, 0, 0]);
  });
});
