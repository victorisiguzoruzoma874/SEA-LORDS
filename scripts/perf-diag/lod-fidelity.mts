// Diagnostic: how faithful is a lower cannon LOD to the full model? Triangle counts, bounding boxes and silhouette overlap (IoU) along the three axes.
// Not part of the game. Run: npx tsx scripts/perf-diag/lod-fidelity.mts [full.glb] [lod.glb]
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

const dir = 'packages/client/public/models/world/props/';
const [full, lod] = [process.argv[2] ?? dir + 'cannon.glb', process.argv[3] ?? dir + 'cannon_mid.glb'];
async function load(path: string): Promise<THREE.BufferGeometry> {
  const buf = readFileSync(path); const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder as never);
  const gltf: any = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
  gltf.scene.updateMatrixWorld(true);
  const pos: number[] = [];
  gltf.scene.traverse((o: any) => {
    if (!o.isMesh) return; const g = o.geometry, p = g.getAttribute('position'), idx = g.index;
    const v = new THREE.Vector3(), at = (i: number) => { v.set(p.getX(i), p.getY(i), p.getZ(i)).applyMatrix4(o.matrixWorld); pos.push(v.x, v.y, v.z); };
    if (idx) for (let i = 0; i < idx.count; i++) at(idx.getX(i)); else for (let i = 0; i < p.count; i++) at(i);
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeBoundingBox(); return g;
}
/** Rasterise the projection of all triangles along an axis into an N x N occupancy grid (bounds shared so both models use the same frame). */
function silhouette(g: THREE.BufferGeometry, axis: 0 | 1 | 2, box: THREE.Box3, N = 256): Uint8Array {
  const [a, b] = axis === 0 ? [1, 2] : axis === 1 ? [0, 2] : [0, 1];
  const lo = [box.min.x, box.min.y, box.min.z], hi = [box.max.x, box.max.y, box.max.z];
  const sx = (N - 1) / (hi[a]! - lo[a]!), sy = (N - 1) / (hi[b]! - lo[b]!), out = new Uint8Array(N * N), p = g.getAttribute('position');
  const P = (i: number) => [(p.getX(i) - 0 + (a === 0 ? 0 : 0)), 0] as const; void P;
  const get = (i: number, k: number) => (k === 0 ? p.getX(i) : k === 1 ? p.getY(i) : p.getZ(i));
  for (let t = 0; t < p.count; t += 3) {
    const xs = [0, 1, 2].map(i => (get(t + i, a) - lo[a]!) * sx), ys = [0, 1, 2].map(i => (get(t + i, b) - lo[b]!) * sy);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(N - 1, Math.ceil(Math.max(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(N - 1, Math.ceil(Math.max(...ys)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const d = (xs[1]! - xs[0]!) * (ys[2]! - ys[0]!) - (xs[2]! - xs[0]!) * (ys[1]! - ys[0]!);
      if (Math.abs(d) < 1e-9) continue;
      const w1 = ((px - xs[0]!) * (ys[2]! - ys[0]!) - (xs[2]! - xs[0]!) * (py - ys[0]!)) / d, w2 = ((xs[1]! - xs[0]!) * (py - ys[0]!) - (px - xs[0]!) * (ys[1]! - ys[0]!)) / d, w0 = 1 - w1 - w2;
      if (w0 >= -0.02 && w1 >= -0.02 && w2 >= -0.02) out[y * N + x] = 1;
    }
  }
  return out;
}
const A = await load(full), B = await load(lod);
const box = A.boundingBox!.clone().union(B.boundingBox!);
console.log('triangles', A.getAttribute('position').count / 3, '->', B.getAttribute('position').count / 3);
console.log('bbox full', A.boundingBox!.min.toArray().map(n => +n.toFixed(3)), A.boundingBox!.max.toArray().map(n => +n.toFixed(3)));
console.log('bbox lod ', B.boundingBox!.min.toArray().map(n => +n.toFixed(3)), B.boundingBox!.max.toArray().map(n => +n.toFixed(3)));
for (const [name, axis] of [['side (x)', 0], ['top (y)', 1], ['front (z)', 2]] as const) {
  const sa = silhouette(A, axis, box), sb = silhouette(B, axis, box); let i = 0, u = 0, areaA = 0, areaB = 0;
  for (let k = 0; k < sa.length; k++) { if (sa[k] && sb[k]) i++; if (sa[k] || sb[k]) u++; areaA += sa[k]!; areaB += sb[k]!; }
  if (process.env.ASCII) { const M = 48, step = 256 / M; for (const [lab, sil] of [['full', sa], ['lod', sb]] as const) { console.log(name, lab); for (let y = 0; y < 256; y += step * 2) { let row = ''; for (let x = 0; x < 256; x += step) { let c = 0; for (let yy = 0; yy < step * 2; yy++) for (let xx = 0; xx < step; xx++) c += sil[(y + yy) * 256 + x + xx]!; row += c > step * step ? '#' : c > 0 ? '.' : ' '; } console.log(row); } } }
  console.log(`silhouette ${name}: IoU ${(i / u).toFixed(3)}  area ratio lod/full ${(areaB / areaA).toFixed(3)}`);
}
