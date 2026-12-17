// @vitest-environment node
// @ts-ignore
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CannonBattery, normalise, type CannonTemplate } from './ship-cannons';
import { gunMounts } from './ship-cannon-plan';
import { hullInfo } from '@ahoy/shared';

async function template(): Promise<CannonTemplate> {
  const b = readFileSync(new URL('../../public/models/world/props/cannon.glb', import.meta.url));
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await new Promise<{ scene: THREE.Group }>((res, rej) => loader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res as never, rej));
  return normalise(gltf.scene);
}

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
});
