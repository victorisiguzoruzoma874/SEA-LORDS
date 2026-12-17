// @vitest-environment node
// @ts-ignore
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CannonBattery, LOD, cannonTier, farGeometry, normalise, normaliseGeometry, type CannonTemplate, type CannonTier } from './ship-cannons';
import { gunMounts } from './ship-cannon-plan';
import { SHIP_CLASS_ORDER, hullInfo } from '@ahoy/shared';

async function parse(file: string): Promise<THREE.Group> {
  const b = readFileSync(new URL(`../../public/models/world/props/${file}`, import.meta.url));
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  return (await new Promise<{ scene: THREE.Group }>((res, rej) => loader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res as never, rej))).scene;
}
async function template(): Promise<CannonTemplate> { return normalise(await parse('cannon.glb')); }
/** The template as the game builds it: full model, mid LOD in the same frame, procedural far LOD. */
async function lodTemplate(): Promise<CannonTemplate> {
  const t = await template();
  t.mid = normaliseGeometry(await parse('cannon_mid.glb'), t.frame);
  t.far = farGeometry(t.geometry);
  return t;
}
const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

describe('the cannon model', () => {
  it('is normalised: unit long toward +Z, standing on y = 0, centred, with baked colours and a small triangle count', async () => {
    const t = await template(), g = t.geometry;
    g.computeBoundingBox(); const b = g.boundingBox!, size = b.getSize(new THREE.Vector3());
    expect(size.z).toBeCloseTo(1, 4);
    expect(b.min.y).toBeCloseTo(0, 5);
    expect((b.min.x + b.max.x) / 2).toBeCloseTo(0, 4); expect((b.min.z + b.max.z) / 2).toBeCloseTo(0, 4);
    // A carriage gun: about half as wide as it is long, a little under half as tall.
    expect(size.x).toBeGreaterThan(0.35); expect(size.x).toBeLessThan(0.75);
    expect(size.y).toBeGreaterThan(0.3); expect(size.y).toBeLessThan(0.7);
    expect(g.getAttribute('color')).toBeTruthy();
    // Orientation: the barrel overhangs the carriage at the MUZZLE (+Z): the wheels, the lowest part, sit behind the middle of the gun.
    const pos = g.getAttribute('position'); let low = 0, n = 0;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0.12) { low += pos.getZ(i); n++; }
    expect(low / n).toBeLessThan(-0.05);
    expect(g.getAttribute('position').count / 3).toBeLessThan(4200);
    // Positions are real floats in metres-per-length, not clamped normalised integers.
    expect(Number.isFinite(b.min.x) && Math.abs(b.max.x) < 2).toBe(true);
    // Not black: the baked colours carry the wood and the iron.
    const c = g.getAttribute('color'); let sum = 0; for (let i = 0; i < c.count; i++) sum += c.getX(i) + c.getY(i) + c.getZ(i);
    expect(sum / (c.count * 3)).toBeGreaterThan(0.08);
  });
  it('a battery puts every gun where the plan says and recoils along its own axis, then settles back', async () => {
    const t = await template(), h = hullInfo('storm_brig'), mounts = gunMounts(h, h.deckAt);
    const bat = new CannonBattery(t, mounts);
    expect(bat.mesh.count).toBe(mounts.length);
    const m = new THREE.Matrix4(), p = new THREE.Vector3();
    const at = (i: number) => { bat.mesh.getMatrixAt(i, m); return p.setFromMatrixPosition(m).clone(); };
    const i = mounts.findIndex(x => x.side === 'port'), rest = at(i);
    expect(rest.x).toBeCloseTo(mounts[i]!.x, 6);
    bat.fire('port'); bat.update(0.18);
    const kicked = at(i);
    expect(kicked.x).toBeLessThan(rest.x - 0.2);                 // port guns point +x: the recoil moves them -x
    expect(Math.abs(kicked.z - rest.z)).toBeLessThan(1e-6);
    const j = mounts.findIndex(x => x.side === 'starboard'); expect(at(j).x).toBeCloseTo(mounts[j]!.x, 6);   // the other side stays put
    for (let k = 0; k < 20; k++) bat.update(0.1);
    expect(at(i).x).toBeCloseTo(rest.x, 6);
  });

  it('lines the lower levels up with the full model: same bounds, same muzzle direction, same colours family', async () => {
    const t = await lodTemplate(), f = t.geometry.boundingBox!, m = t.mid!.boundingBox!, far = t.far!.boundingBox!;
    for (const lod of [m, far]) {
      expect(lod.min.z).toBeGreaterThan(f.min.z - 0.03); expect(lod.max.z).toBeLessThan(f.max.z + 0.03);   // the same length: the muzzle and the breech where they were
      expect(Math.abs(lod.min.y - f.min.y)).toBeLessThan(0.02);                                              // standing on the deck
      expect(lod.max.x - lod.min.x).toBeLessThan(f.max.x - f.min.x + 0.05);
    }
    expect(m.max.z).toBeGreaterThan(f.max.z - 0.03);                      // mid keeps the whole barrel
    expect(t.mid!.getAttribute('color')).toBeTruthy(); expect(t.far!.getAttribute('color')).toBeTruthy();
    expect(t.far!.getAttribute('normal')).toBeTruthy();
  });

  it('triangle budget per level: full ~3.8k, mid 300 to 600, far under 50', async () => {
    const t = await lodTemplate();
    expect(tris(t.geometry)).toBeGreaterThan(3000);
    expect(tris(t.mid!)).toBeGreaterThanOrEqual(300); expect(tris(t.mid!)).toBeLessThanOrEqual(600);
    expect(tris(t.far!)).toBeLessThan(50);
  });

  it('the levels share one instance buffer, geometry and material: recoil is written once, nothing is duplicated per ship', async () => {
    const t = await lodTemplate(), h = hullInfo('storm_brig'), a = new CannonBattery(t, gunMounts(h, h.deckAt)), b = new CannonBattery(t, gunMounts(h, h.deckAt));
    const [full, mid, far] = a.root.children as THREE.InstancedMesh[];
    expect(mid!.instanceMatrix).toBe(full!.instanceMatrix); expect(far!.instanceMatrix).toBe(full!.instanceMatrix);
    expect(b.root.children[1]!.id).not.toBe(mid!.id);
    expect((b.root.children[1] as THREE.InstancedMesh).geometry).toBe(mid!.geometry);   // across ships
    expect(mid!.material).toBe(full!.material);
    a.fire('port'); a.update(0.18);
    const m = new THREE.Matrix4(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
    for (let i = 0; i < full!.count; i++) { full!.getMatrixAt(i, m); p1.setFromMatrixPosition(m); far!.getMatrixAt(i, m); p2.setFromMatrixPosition(m); expect(p1.distanceTo(p2)).toBe(0); }
  });

  it('shows exactly one level at a time, with a dead band at each boundary and the right triangle counts for every ship class', async () => {
    const t = await lodTemplate();
    for (const cls of SHIP_CLASS_ORDER) {
      const h = hullInfo(cls), mounts = gunMounts(h, h.deckAt), bat = new CannonBattery(t, mounts);
      const seen: Array<[number, CannonTier, number]> = [];
      for (const d of [10, LOD.full * 0.95, LOD.full * 1.05, LOD.full * 1.2, LOD.mid * 1.2, LOD.hide * 1.2]) { bat.setDistance(d); seen.push([d, bat.level, bat.triangles]); }
      expect(seen.map((x) => x[1])).toEqual([0, 0, 0, 1, 2, 3]);                  // 1.05x the edge is still inside the dead band
      expect(seen[0]![2]).toBe(tris(t.geometry) * mounts.length);
      expect(seen[3]![2]).toBe(tris(t.mid!) * mounts.length);
      expect(seen[4]![2]).toBe(tris(t.far!) * mounts.length);
      expect(seen[5]![2]).toBe(0);
      expect((bat.root.children as THREE.Object3D[]).filter((c) => c.visible)).toHaveLength(bat.level === 3 ? 0 : 1);
    }
  });

  it('does not flicker on a boundary and without a mid file keeps the full model there', () => {
    let tier: CannonTier = 0;
    const flips: number[] = [];
    for (const d of [99, 101, 103, 99, 97, 101, 108, 112, 106, 100, 93, 91]) { const n = cannonTier(d, tier); if (n !== tier) flips.push(d); tier = n; }
    expect(flips).toEqual([112, 91]);   // out once clearly past 108, back only when clearly below 92
    expect(cannonTier(150, 0, false)).toBe(0);
    expect(cannonTier(400, 0, false)).toBe(2);
  });

  it('is culled by the real extent of the battery: a sphere around every gun, not the single unit gun', async () => {
    const t = await lodTemplate(), h = hullInfo('iron_frigate'), mounts = gunMounts(h, h.deckAt), bat = new CannonBattery(t, mounts);
    const span = Math.max(...mounts.map((m) => m.z)) - Math.min(...mounts.map((m) => m.z));
    for (const m of bat.root.children as THREE.InstancedMesh[]) {
      expect(m.frustumCulled).toBe(true);
      expect(m.boundingSphere!.radius).toBeGreaterThanOrEqual(span / 2);
      for (const g of mounts) expect(m.boundingSphere!.containsPoint(new THREE.Vector3(g.x, g.y, g.z))).toBe(true);
    }
    // A camera looking away from the ship must not draw it; one looking at it must.
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 2000); cam.position.set(0, 5, 0); cam.lookAt(0, 5, 100); cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
    const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    bat.root.position.set(0, 0, 100); bat.root.updateMatrixWorld(true);
    expect(fr.intersectsObject(bat.mesh)).toBe(true);
    bat.root.position.set(0, 0, -300); bat.root.updateMatrixWorld(true);
    expect(fr.intersectsObject(bat.mesh)).toBe(false);
  });
});
