// Island scenery made from the world models (world/model-library.ts, world/pack-trees.ts), one IslandExtra per island:
//   • landmark trees: a banyan, an old tree and a pine grove standing where big trees of the shared layout
//     are (the forest leaves those trees out, so the solid trunk the server knows is the landmark's);
//   • undergrowth: the nature pack's flowers, ferns, mushrooms, reeds and stones scattered between the trees;
// All of it is cosmetic and loads late: an island is complete without it (and stays so in Node, where nothing loads).
import * as THREE from 'three';
import { groundY, hash, islandLayout, pushOutOfStructures, shoreRadius, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra } from './island-extras';
import { canLoadWorldModels, loadWorldModels, worldModelNow } from './model-library';
import { landmarkTrees, loadUndergrowth, type UndergrowthKind } from './pack-trees';

const TAU = Math.PI * 2;

/** How many undergrowth pieces an island gets per square metre of its disc (the same on every quality: it is scenery you walk through). */
export const UNDERGROWTH_DENSITY = 0.0065;

export interface UndergrowthSpot { x: number; z: number; y: number; kind: UndergrowthKind; yaw: number; scale: number; pick: number }

/**
 * Where the undergrowth of an island goes (world coordinates). Deterministic and pure: half the pieces sit by a tree
 * (ferns and mushrooms in its shade), the rest are spread over the open ground (flowers and grass on the meadows,
 * reeds and stones low by the shore, succulents on the dry sand). Nothing stands in a building, a fence or the sea.
 */
export function undergrowthPlan(def: IslandDef): UndergrowthSpot[] {
  const lay = islandLayout(def), out: UndergrowthSpot[] = [];
  const want = Math.round(Math.PI * def.radius * def.radius * UNDERGROWTH_DENSITY);
  const trees = lay.trees.filter(t => !t.dead);
  for (let k = 0; out.length < want && k < want * 4; k++) {
    let x: number, z: number, shade = false;
    if (k % 2 === 0 && trees.length) {
      const t = trees[Math.floor(hash(k, 401, def.seed) * trees.length)], a = hash(k, 402, def.seed) * TAU, r = 1.3 + 4 * hash(k, 403, def.seed);
      x = t.x + Math.cos(a) * r; z = t.z + Math.sin(a) * r; shade = true;
    } else {
      const a = hash(k, 404, def.seed) * TAU, r = shoreRadius(def, a) * Math.sqrt(hash(k, 405, def.seed)) * 0.97;
      x = def.x + Math.cos(a) * r; z = def.z + Math.sin(a) * r;
    }
    const y = groundY(x, z);
    if (y < 0.6 || pushOutOfStructures(x, z, 0.5).blocked) continue;
    const h = hash(k, 406, def.seed);
    let kind: UndergrowthKind;
    if (y < 1.5) kind = h < 0.5 ? 'reed' : h < 0.8 ? 'rock' : 'succulent';
    else if (y < 3) kind = h < 0.35 ? 'succulent' : h < 0.6 ? 'rock' : h < 0.85 ? 'grass' : 'flower';
    else if (shade) kind = h < 0.4 ? 'fern' : h < 0.65 ? 'mushroom' : h < 0.85 ? 'flower' : 'rock';
    else kind = h < 0.45 ? 'flower' : h < 0.8 ? 'grass' : h < 0.9 ? 'fern' : 'rock';
    out.push({ x, z, y, kind, yaw: hash(k, 407, def.seed) * TAU, scale: 0.8 + 0.9 * hash(k, 408, def.seed), pick: hash(k, 409, def.seed) });
  }
  return out;
}

/** The scenery of one island. Returns null where nothing can load (Node). */
export function buildIslandFolk(def: IslandDef, _quality: Quality): IslandExtra | null {
  if (!canLoadWorldModels()) return null;
  const group = new THREE.Group();
  group.name = `island-folk:${def.id}`;
  const near = new THREE.Group();   // undergrowth: only worth drawing from close by
  near.name = 'island-folk:near';
  group.add(near);
  let disposed = false;
  const owned: { dispose(): void }[] = [];
  const mats: THREE.MeshStandardMaterial[] = [];
  const lx = (x: number) => x - def.x, lz = (z: number) => z - def.z;

  // ── Landmark trees (visible from the sea: they belong to the island's silhouette).
  const marks = landmarkTrees(def);
  void loadWorldModels(marks.map(l => l.model)).then(() => {
    if (disposed) return;
    for (const l of marks) {
      const inst = worldModelNow(l.model);
      if (!inst) continue;
      const k = l.height / inst.size.y;
      inst.root.scale.setScalar(k);
      // Trees sit a touch low so roots bite.
      inst.root.position.set(lx(l.tree.x), l.tree.y - 0.35, lz(l.tree.z));
      inst.root.rotation.y = hash(Math.round(l.tree.x), Math.round(l.tree.z), def.seed) * TAU;
      inst.root.traverse(o => { o.userData.skipAutoShadow = true; });
      group.add(inst.root);
    }
  });

  // ── Undergrowth: one instanced mesh per pack model.
  void loadUndergrowth().then(models => {
    if (disposed || !models) return;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: true, side: THREE.DoubleSide });
    mats.push(mat); owned.push(mat);
    const byKind = new Map<UndergrowthKind, typeof models>();
    for (const m of models) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m]);
    const lists = new Map<THREE.BufferGeometry, UndergrowthSpot[]>();
    for (const s of undergrowthPlan(def)) {
      const set = byKind.get(s.kind);
      if (!set?.length) continue;
      const g = set[Math.min(set.length - 1, Math.floor(s.pick * set.length))].geometry;
      lists.set(g, [...(lists.get(g) ?? []), s]);
    }
    const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const [geo, spots] of lists) {
      const im = new THREE.InstancedMesh(geo, mat, spots.length);
      im.userData.skipAutoShadow = true; im.receiveShadow = true;
      spots.forEach((s, i) => { q.setFromEuler(e.set(0, s.yaw, 0)); mtx.compose(p.set(lx(s.x), s.y - 0.03, lz(s.z)), q, sc.setScalar(s.scale)); im.setMatrixAt(i, mtx); });
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      near.add(im); owned.push(im);
    }
  });

  return {
    name: 'folk', group, wetMaterials: mats,
    update(c) { near.visible = c.close; },
    dispose() {
      disposed = true;
      for (const o of owned) o.dispose();
      group.removeFromParent();
    },
  };
}
