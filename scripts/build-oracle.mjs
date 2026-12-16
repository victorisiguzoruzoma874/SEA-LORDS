// Builds the Moonbound Oracle (the boss of Whisper Steps) from the artist's scan: one 740 k-vertex statue split over twelve meshes and a 2048 px
// texture (about 37 MB) becomes a game model: welded, simplified with meshoptimizer, the texture shrunk, scaled to the Empress's height
// (EMPRESS_HEIGHT in packages/client/src/world/empress-motion.ts) with its feet on y = 0 and the body centred on x = z = 0.
//
//   node scripts/build-oracle.mjs <source.glb> [outDir=packages/client/public/models/boss]
//
// Writes oracle.glb (medium / high quality) and oracle-low.glb. Needs python3 with Pillow (the texture resize only).
// The model is a static statue (no skeleton): empress-view.ts floats, tilts and slams it procedurally. Extra empty nodes mark the spots the
// view hangs things on, found from the geometry itself: eye_L, eye_R (they glow), hand_L, hand_R (R holds the staff), staff_tip (the lowest
// point of the staff: it strikes the floor in the staff slam) and crescent (the moon on top of the staff).
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { MeshoptSimplifier } from 'meshoptimizer';

export const ORACLE_HEIGHT = 2.6 * 2.3;   // metres (= EMPRESS_HEIGHT)
export const TIERS = [
  { file: 'oracle.glb', triangles: 34000, texture: 1024 },
  { file: 'oracle-low.glb', triangles: 11000, texture: 512 },
];

/** Reads a GLB: its JSON, binary chunk and the merged geometry of every mesh (positions, normals, uvs, indices). */
export function readScan(path) {
  const b = readFileSync(path);
  const jl = b.readUInt32LE(12), j = JSON.parse(b.subarray(20, 20 + jl).toString());
  const bin = b.subarray(20 + jl + 8);
  const acc = (i) => {
    const a = j.accessors[i], bv = j.bufferViews[a.bufferView];
    const n = { VEC3: 3, VEC2: 2, SCALAR: 1 }[a.type];
    const Ctor = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
    const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = bv.byteStride, size = Ctor.BYTES_PER_ELEMENT;
    const out = new Ctor(a.count * n);
    const dv = new DataView(bin.buffer, bin.byteOffset + off, stride ? stride * a.count : a.count * n * size);
    const get = { 5126: 'getFloat32', 5123: 'getUint16', 5125: 'getUint32' }[a.componentType];
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = dv[get]((stride ?? n * size) * k + c * size, true);
    return out;
  };
  const P = [], N = [], U = [], I = [];
  let base = 0;
  for (const m of j.meshes) for (const p of m.primitives) {
    const pos = acc(p.attributes.POSITION), nor = acc(p.attributes.NORMAL), uv = acc(p.attributes.TEXCOORD_0), idx = acc(p.indices);
    P.push(pos); N.push(nor); U.push(uv); I.push(idx.map(v => v + base)); base += pos.length / 3;
  }
  const cat = (arrs, Ctor) => { const n = arrs.reduce((s, a) => s + a.length, 0), o = new Ctor(n); let k = 0; for (const a of arrs) { o.set(a, k); k += a.length; } return o; };
  const img = j.images[0], bv = j.bufferViews[img.bufferView];
  return { pos: cat(P, Float32Array), nor: cat(N, Float32Array), uv: cat(U, Float32Array), idx: cat(I, Uint32Array), jpeg: Buffer.from(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength)) };
}

/** Merges vertices that share position, normal and uv (the twelve chunks duplicate their seams). */
export function weld(s) {
  const key = (i) => { const q = (v, k) => Math.round(v * k); return `${q(s.pos[i * 3], 1e5)},${q(s.pos[i * 3 + 1], 1e5)},${q(s.pos[i * 3 + 2], 1e5)},${q(s.uv[i * 2], 2e4)},${q(s.uv[i * 2 + 1], 2e4)}`; };
  const map = new Map(), remap = new Uint32Array(s.pos.length / 3); const keep = [];
  for (let i = 0; i < remap.length; i++) { const k = key(i); let r = map.get(k); if (r === undefined) { r = keep.length; keep.push(i); map.set(k, r); } remap[i] = r; }
  const pos = new Float32Array(keep.length * 3), nor = new Float32Array(keep.length * 3), uv = new Float32Array(keep.length * 2);
  keep.forEach((o, r) => { pos.set(s.pos.subarray(o * 3, o * 3 + 3), r * 3); nor.set(s.nor.subarray(o * 3, o * 3 + 3), r * 3); uv.set(s.uv.subarray(o * 2, o * 2 + 2), r * 2); });
  const idx = new Uint32Array(s.idx.length); let n = 0;
  for (let t = 0; t < s.idx.length; t += 3) {
    const a = remap[s.idx[t]], b = remap[s.idx[t + 1]], c = remap[s.idx[t + 2]];
    if (a === b || b === c || a === c) continue;
    idx[n++] = a; idx[n++] = b; idx[n++] = c;
  }
  return { ...s, pos, nor, uv, idx: idx.slice(0, n) };
}

/** Simplifies to about `triangles` (positions, normals and uvs all steer the collapse), then drops the vertices nothing uses. */
export function simplify(s, triangles) {
  const attr = new Float32Array((s.pos.length / 3) * 5);
  for (let i = 0; i < s.pos.length / 3; i++) attr.set([s.nor[i * 3], s.nor[i * 3 + 1], s.nor[i * 3 + 2], s.uv[i * 2], s.uv[i * 2 + 1]], i * 5);
  const [idx, simplifyError] = MeshoptSimplifier.simplifyWithAttributes(s.idx, s.pos, 3, attr, 5, [0.4, 0.4, 0.4, 3, 3], null, triangles * 3, 0.5, ['Prune', 'Permissive']);
  console.log(`  simplified to ${idx.length / 3} triangles (target ${triangles}, error ${simplifyError.toFixed(4)})`);
  const [remap, count] = MeshoptSimplifier.compactMesh(idx);   // rewrites idx in place; remap[old] = new vertex number (or 0xffffffff when unused)
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), uv = new Float32Array(count * 2);
  for (let o = 0; o < remap.length; o++) { const r = remap[o]; if (r === 0xffffffff) continue; pos.set(s.pos.subarray(o * 3, o * 3 + 3), r * 3); nor.set(s.nor.subarray(o * 3, o * 3 + 3), r * 3); uv.set(s.uv.subarray(o * 2, o * 2 + 2), r * 2); }
  return { ...s, pos, nor, uv, idx };
}

/** Finds the hang-points in the ORIGINAL scan's coordinates (+Z is the front, +X her right hand holding the staff, feet at the lowest y). */
export function locate(s) {
  const n = s.pos.length / 3, P = (i) => [s.pos[i * 3], s.pos[i * 3 + 1], s.pos[i * 3 + 2]];
  let y0 = Infinity, y1 = -Infinity; for (let i = 0; i < n; i++) { const y = s.pos[i * 3 + 1]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const mean = (f) => { let c = 0, x = 0, y = 0, z = 0; for (let i = 0; i < n; i++) { const p = P(i); if (f(p)) { c++; x += p[0]; y += p[1]; z += p[2]; } } if (!c) throw new Error('locate: no vertices'); return [x / c, y / c, z / c]; };
  const staffTip = mean(p => p[0] > 0.28 && p[0] < 0.45 && p[1] < y0 + 0.02);
  const crescent = mean(p => p[0] > 0.25 && p[1] > y1 - 0.2);
  const handR = mean(p => Math.abs(p[0] - 0.35) < 0.06 && Math.abs(p[1] - 0.285) < 0.04 && p[2] > 0.1);
  const handL = mean(p => Math.abs(p[0] + 0.43) < 0.07 && Math.abs(p[1]) < 0.05);
  const eyeZ = (ex, ey) => { let z = -Infinity; for (let i = 0; i < n; i++) { const p = P(i); if (Math.hypot(p[0] - ex, p[1] - ey) < 0.012 && p[2] > z) z = p[2]; } return z; };
  const eyes = [[-0.038, 0.676], [0.006, 0.676]].map(([x, y]) => [x, y, eyeZ(x, y)]);
  return { y0, y1, staffTip, crescent, handR, handL, eyeL: eyes[0], eyeR: eyes[1] };
}

function resizeTexture(jpeg, size) {
  const dir = mkdtempSync(join(tmpdir(), 'oracle-')), src = join(dir, 'in.jpg'), dst = join(dir, 'out.jpg');
  writeFileSync(src, jpeg);
  execFileSync('python3', ['-c', 'import sys;from PIL import Image;im=Image.open(sys.argv[1]).convert("RGB");s=int(sys.argv[3]);im.resize((s,s),Image.LANCZOS).save(sys.argv[2],"JPEG",quality=86,optimize=True)', src, dst, String(size)]);
  return readFileSync(dst);
}

/** Writes a binary glTF: one mesh node plus empty marker nodes. */
export function writeGlb(path, m, jpeg, marks) {
  const pad = (b, f = 0) => { const r = (4 - (b.length % 4)) % 4; return r ? Buffer.concat([b, Buffer.alloc(r, f)]) : b; };
  const use16 = m.pos.length / 3 < 65536;
  const idx = use16 ? Uint16Array.from(m.idx) : m.idx;
  const chunks = [Buffer.from(m.pos.buffer, m.pos.byteOffset, m.pos.byteLength), Buffer.from(m.nor.buffer, m.nor.byteOffset, m.nor.byteLength), Buffer.from(m.uv.buffer, m.uv.byteOffset, m.uv.byteLength), Buffer.from(idx.buffer, idx.byteOffset, idx.byteLength), jpeg].map(c => pad(c));
  const offs = []; let o = 0; for (const c of chunks) { offs.push(o); o += c.length; }
  const lens = [m.pos.byteLength, m.nor.byteLength, m.uv.byteLength, idx.byteLength, jpeg.length];
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.pos.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], m.pos[i + c]); mx[c] = Math.max(mx[c], m.pos[i + c]); }
  const names = Object.keys(marks);
  const json = {
    asset: { version: '2.0', generator: 'scripts/build-oracle.mjs' },
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ name: 'oracle', children: [1, ...names.map((_, k) => 2 + k)] }, { name: 'oracle_body', mesh: 0 }, ...names.map(k => ({ name: k, translation: marks[k] }))],
    meshes: [{ name: 'oracle_body', primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    materials: [{ name: 'oracle', doubleSided: true, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.8 } }],
    textures: [{ source: 0, sampler: 0 }], samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }],
    images: [{ bufferView: 4, mimeType: 'image/jpeg' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: m.pos.length / 3, type: 'VEC3', min: mn, max: mx },
      { bufferView: 1, componentType: 5126, count: m.nor.length / 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: m.uv.length / 2, type: 'VEC2' },
      { bufferView: 3, componentType: use16 ? 5123 : 5125, count: idx.length, type: 'SCALAR' },
    ],
    bufferViews: [34962, 34962, 34962, 34963, undefined].map((target, k) => ({ buffer: 0, byteOffset: offs[k], byteLength: lens[k], ...(target ? { target } : {}) })),
    buffers: [{ byteLength: o }],
  };
  const js = pad(Buffer.from(JSON.stringify(json)), 0x20), bin = Buffer.concat(chunks);
  const head = Buffer.alloc(12); head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
  const ch = (len, type) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.write(type, 4); return h; };
  writeFileSync(path, Buffer.concat([head, ch(js.length, 'JSON'), js, ch(bin.length, 'BIN\0'), bin]));
}

async function main() {
  const [src, outArg] = process.argv.slice(2);
  if (!src) { console.error('usage: node scripts/build-oracle.mjs <source.glb> [outDir]'); process.exit(1); }
  const out = resolve(outArg ?? 'packages/client/public/models/boss'); mkdirSync(out, { recursive: true });
  await MeshoptSimplifier.ready;
  const raw = readScan(src); console.log(`scan: ${raw.pos.length / 3} vertices, ${raw.idx.length / 3} triangles`);
  const welded = weld(raw); console.log(`welded: ${welded.pos.length / 3} vertices`);
  const loc = locate(welded), S = ORACLE_HEIGHT / (loc.y1 - loc.y0), cx = -0.02;
  const place = ([x, y, z]) => [(x - cx) * S, (y - loc.y0) * S, z * S];
  const marks = { eye_L: place(loc.eyeL), eye_R: place(loc.eyeR), hand_L: place(loc.handL), hand_R: place(loc.handR), staff_tip: place(loc.staffTip), crescent: place(loc.crescent) };
  for (const t of TIERS) {
    const m = simplify(welded, t.triangles);
    for (let i = 0; i < m.pos.length; i += 3) { const p = place([m.pos[i], m.pos[i + 1], m.pos[i + 2]]); m.pos[i] = p[0]; m.pos[i + 1] = p[1]; m.pos[i + 2] = p[2]; }
    writeGlb(join(out, t.file), m, resizeTexture(raw.jpeg, t.texture), marks);
    console.log(`${t.file}: ${m.idx.length / 3} triangles, ${m.pos.length / 3} vertices, texture ${t.texture}`);
  }
  console.log('marks (metres, feet at y 0):', JSON.stringify(marks));
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) await main();
