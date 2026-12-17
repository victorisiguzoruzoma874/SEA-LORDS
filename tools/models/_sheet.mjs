// Contact sheet of the shipped Paladin through its clips: skins the real vertices at chosen times and splats them (depth-shaded, one colour per mesh) with sharp.
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import sharp from 'sharp';
globalThis.self = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, width: 1, height: 1, addEventListener(t, cb) { if (t === 'load') setTimeout(cb, 0); }, removeEventListener() {}, set src(v) {} }) };
const file = process.argv[2], out = process.argv[3], spec = process.argv.slice(4);   // clip@t,clip@t,...  (t in seconds or "impact")
const buf = fs.readFileSync(file);
const gltf = await new Promise((res, rej) => { const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder); l.parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), '', res, rej); });
const clips = new Map(gltf.animations.map(a => [a.name, a]));
console.log('clips', clips.size, [...clips.keys()].join(' '));
const scene = gltf.scene; const meshes = []; scene.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
const mixer = new THREE.AnimationMixer(scene);
const W = 220, H = 300, SC = 1.45, COLS = [[170,175,185],[225,90,70],[80,140,230],[230,200,80]];
const frames = [];
for (const s of spec) {
  const [name, tt] = s.split('@'); const clip = clips.get(name); if (!clip) { console.log('missing', name); continue; }
  const t = tt === 'impact' ? (clip.userData.impact ?? clip.duration / 2) : Number(tt);
  mixer.stopAllAction(); mixer.clipAction(clip).play(); mixer.setTime(Math.min(t, clip.duration)); scene.updateMatrixWorld(true);
  for (const view of ['front', 'side']) {
    const px = Buffer.alloc(W * H * 3, 24), zb = new Float32Array(W * H).fill(-1e9);
    const v = new THREE.Vector3(); let minY = 1e9, maxY = -1e9, minX = 1e9, maxX = -1e9, bad = 0;
    meshes.forEach((m, mi) => { const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); m.applyBoneTransform(i, v); v.applyMatrix4(m.matrixWorld);
      if (!Number.isFinite(v.x + v.y + v.z)) { bad++; continue; }
      minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y); minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
      const sx = view === 'front' ? v.x : v.z, depth = view === 'front' ? v.z : -v.x;
      const X = Math.round(W / 2 + sx * 100 * SC / 1), Y = Math.round(H - 20 - v.y * 100 * SC * 0.5 * 1.0 / 0.5 * 0.5);
      // metres → pixels: 1 m = 100*SC*0.5.. keep simple scale
      const x = Math.round(W / 2 + sx * 1.45), y = Math.round(H - 14 - v.y * 1.45);
      for (let dx = -1; dx < 2; dx++) for (let dy = -1; dy < 2; dy++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue; const k = yy * W + xx; if (depth > zb[k]) { zb[k] = depth; const sh = 0.55 + 0.45 * Math.max(0, Math.min(1, (depth + 60) / 120)); const c = COLS[mi % 4]; px[k*3]=c[0]*sh; px[k*3+1]=c[1]*sh; px[k*3+2]=c[2]*sh; } }
    } });
    // ground line
    for (let x = 0; x < W; x++) { const k = (H - 14) * W + x; px[k*3]=90; px[k*3+1]=90; px[k*3+2]=90; }
    frames.push({ label: `${name}@${t.toFixed(2)} ${view}`, px, stat: `h ${(maxY-minY).toFixed(2)} y0 ${minY.toFixed(2)} x[${minX.toFixed(2)},${maxX.toFixed(2)}] bad ${bad}` });
  }
  console.log(`${name}@${t.toFixed(2)}`, frames.at(-1).stat);
}
const cols = Math.min(8, frames.length), rows = Math.ceil(frames.length / cols);
const sheet = Buffer.alloc(cols * W * rows * H * 3, 24);
frames.forEach((f, i) => { const cx = (i % cols) * W, cy = Math.floor(i / cols) * H; for (let y = 0; y < H; y++) f.px.copy(sheet, ((cy + y) * cols * W + cx) * 3, y * W * 3, (y + 1) * W * 3); });
await sharp(sheet, { raw: { width: cols * W, height: rows * H, channels: 3 } }).png().toFile(out);
console.log('wrote', out, cols * W, 'x', rows * H);
