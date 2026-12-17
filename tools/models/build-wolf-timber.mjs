// Bakes the Timber Wolf (incoming-models/animals-animated/timber_wolf.glb, a rigged wolf with 13 hand-made clips) into the boss wolf's model:
//   cd tools/models && node build-wolf-timber.mjs        (shares tools/ships' node_modules, see optimize-models.mjs)
// -> packages/client/public/models/animals/wolf-timber.glb. What it does:
//   * keeps nine of the clips and renames them for ClipCanineRig / WolfFigure: idle (PatrolIdle), walk, trot, gallop (the same Trot: the model's
//     run; the rig times it faster), roar (CombatIdleFlavour, the snarl), combat (CombatIdle, the guard stance), bite, jump, recoil;
//   * takes the travel out of `bite` and `jump` (the source pounces 3.4 m: the server moves the wolf, so the clip stays on the spot);
//   * cuts the textures to 512 WebP, makes the fur alpha a cut-out (no sorting trouble) and drops the unused nodes.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO, Logger } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, textureCompress, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = resolve(repo, 'incoming-models/animals-animated/timber_wolf.glb');
const OUT = resolve(repo, 'packages/client/public/models/animals/wolf-timber.glb');
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(SRC); doc.setLogger(new Logger(Logger.Verbosity.WARN));
const root = doc.getRoot();

const KEEP = { idle: 'Wolf_PatrolIdle', walk: 'Wolf_Walk', trot: 'Wolf_Trot', gallop: 'Wolf_Trot', roar: 'Wolf_CombatIdleFlavour', combat: 'Wolf_CombatIdle', bite: 'Wolf_Combat_AtK_Bite', jump: 'Wolf_Jump', recoil: 'Wolf_Combat_Recoil_OnSpot' };
const IN_PLACE = new Set(['bite', 'jump']);
const bySource = new Map(root.listAnimations().map((a) => [a.getName(), a]));

// Matrix helpers (column-major 4x4 as in glTF): the world rotation+scale of a node's parent turns a COM translation into world metres.
const mulV = (m, v) => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2], m[1] * v[0] + m[5] * v[1] + m[9] * v[2], m[2] * v[0] + m[6] * v[1] + m[10] * v[2]];
const inv3 = (m) => { const [a, b, c, d, e, f, g, h, i] = [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10]]; const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  const r = [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((x) => x / det);
  return [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1]; };

const mul4 = (a, b) => { const o = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; };
const trs = (t, q, sc) => { const [x, y, z, w] = q;
  const R = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0, 2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0, 2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0, 0, 0, 0, 1];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) R[c * 4 + r] *= sc[c];
  R[12] = t[0]; R[13] = t[1]; R[14] = t[2]; return R; };
/** World matrix of `node`, with every node the clip animates taken at its first frame (the clip turns the model's root: NPC). */
const worldAt = (node, anim) => {
  const chain = []; for (let n = node; n; n = n.getParentNode()) chain.unshift(n);
  let M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (const n of chain) {
    let t = n.getTranslation(), q = n.getRotation(), sc = n.getScale();
    for (const c of anim.listChannels()) if (c.getTargetNode() === n) { const o = c.getSampler().getOutput().getArray(), p = c.getTargetPath(); if (p === 'translation') t = [...o.slice(0, 3)]; else if (p === 'rotation') q = [...o.slice(0, 4)]; else if (p === 'scale') sc = [...o.slice(0, 3)]; }
    M = mul4(M, trs(t, q, sc));
  }
  return M;
};
const made = [];
for (const [name, src] of Object.entries(KEEP)) {
  const s = bySource.get(src); if (!s) throw new Error('missing clip ' + src);
  let a = s;
  if (made.some((m) => m.src === src)) {                 // gallop: a second copy of Trot
    a = doc.createAnimation(name);
    const map = new Map();
    for (const c of s.listChannels()) {
      const smp = s.listSamplers().find((x) => x === c.getSampler());
      const ns = doc.createAnimationSampler().setInput(smp.getInput()).setOutput(smp.getOutput()).setInterpolation(smp.getInterpolation());
      a.addSampler(ns);
      a.addChannel(doc.createAnimationChannel().setTargetNode(c.getTargetNode()).setTargetPath(c.getTargetPath()).setSampler(ns));
    }
  } else a.setName(name);
  made.push({ name, src, anim: a });
  if (IN_PLACE.has(name)) {
    const com = root.listNodes().find((n) => n.getName() === 'Canine_COM_00');
    const ch = a.listChannels().find((c) => c.getTargetNode() === com && c.getTargetPath() === 'translation');
    if (!ch) throw new Error('no COM translation in ' + name);
    const M = worldAt(com.getParentNode(), a), Mi = inv3(M);
    const out = ch.getSampler().getOutput(), arr = out.getArray().slice(), n = arr.length / 3, p0 = [arr[0], arr[1], arr[2]];
    for (let i = 0; i < n; i++) {
      const d = mulV(M, [arr[i * 3] - p0[0], arr[i * 3 + 1] - p0[1], arr[i * 3 + 2] - p0[2]]);   // world-space displacement from the first frame
      const keep = mulV(Mi, [0, d[1], 0]);                                                         // only the up/down part stays
      arr[i * 3] = p0[0] + keep[0]; arr[i * 3 + 1] = p0[1] + keep[1]; arr[i * 3 + 2] = p0[2] + keep[2];
    }
    out.setArray(arr);
  }
}
const keepSet = new Set(made.map((m) => m.anim));
for (const a of root.listAnimations()) if (!keepSet.has(a)) a.dispose();

for (const m of root.listMaterials()) { m.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(false).setRoughnessFactor(0.92).setMetallicFactor(0); }
await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(OUT, doc);
console.log('wrote', OUT, root.listAnimations().map((a) => `${a.getName()}(${a.listChannels().length})`).join(' '));
