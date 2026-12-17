// Diagnostic: cannon triangles per ship class at each level of detail (full model / mid / far), from the real files and the real mount plan.
// Not part of the game. Run: npx tsx scripts/perf-diag/cannon-tris.mts
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { SHIP_CLASS_ORDER, hullInfo } from '@ahoy/shared';
import { farGeometry, normalise, normaliseGeometry } from '../../packages/client/src/world/ship-cannons';
import { gunMounts } from '../../packages/client/src/world/ship-cannon-plan';

const dir = 'packages/client/public/models/world/props/';
async function parse(file: string): Promise<THREE.Group> {
  const b = readFileSync(dir + file), loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder as never);
  return ((await new Promise((res, rej) => loader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res as never, rej))) as { scene: THREE.Group }).scene;
}
const tris = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;
const t = normalise(await parse('cannon.glb')); const mid = normaliseGeometry(await parse('cannon_mid.glb'), t.frame), far = farGeometry(t.geometry);
console.log(`per gun: full ${tris(t.geometry)}  mid ${tris(mid)}  far ${tris(far)}`);
console.log('class            guns   full      mid     far');
for (const c of SHIP_CLASS_ORDER) {
  const h = hullInfo(c), n = gunMounts(h, h.deckAt).length;
  console.log(`${c.padEnd(16)} ${String(n).padStart(4)} ${String(n * tris(t.geometry)).padStart(7)} ${String(n * tris(mid)).padStart(8)} ${String(n * tris(far)).padStart(7)}`);
}
