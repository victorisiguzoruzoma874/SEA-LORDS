// Builds the Paladin (the sword-and-shield fighter that plays every hostile NPC on a ship and the guardian of the Whisper Steps summit) from the
// Mixamo FBX exports in the repository root: one web-ready GLB with the skinned body and EVERY animation baked in.
//
//   cd tools/ships && npm install        # once: this script shares that folder's node_modules (see ../models/node_modules link)
//   node tools/models/build-paladin.mjs [sourceDir=<repo root>] [outFile=packages/client/public/models/world/characters/paladin.glb]
//
// Inputs (all Mixamo, centimetres, Y up, facing +Z):
//   * the SKIN comes from `Fast Run.fbx` (the "with skin" exports of Walking / Fast Run / Sword And Shield Slash carry the same Paladin J Nordstrom:
//     body, helmet, sword, shield, one 69-bone skeleton and a 4 K diffuse texture). Mesh names in the file are shuffled; the code does not rely on them.
//   * the CLIPS come from every other FBX (CLIPS below). Files made for another Mixamo character (the "Standing Melee ..." set was exported on a bearded
//     brute with an axe) are retargeted by bone name: local rotations are copied (Mixamo's auto-rigger gives every character the same rest rotations),
//     the hips' height is scaled to this body, and the hips' ground travel is removed (the game moves the figure; the clip only plays the body).
//   * `Sword_-_heavy_slash_A.glb` (an Unreal-mannequin skeleton) is retargeted by WORLD-space rotation deltas between the two rest poses.
// Output: the body welded and simplified, the diffuse texture only (WebP), clips resampled to drop redundant keys, EXT_meshopt_compression.
// Each animation carries `extras: { loop, speed }` (speed = the ground speed, cm/s of the source, the clip was authored for; 0 when it stays in place).
import fs from 'node:fs';
import { resolveObjectURL } from 'node:buffer';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, resample, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');

export const SKIN_FILE = 'Fast Run.fbx';
/** Triangles for the whole figure (body + helmet + sword + shield): up to ~10 fight on screen at once. */
const TRIANGLES = 9000;
const TEXTURE = 1024;

/**
 * The clips: [name, file, loop, t0, t1, impact]. t0..t1 is the window cut out of the source (s; the exports hold long rests before and after the action, and the
 * combos and the slash file several cuts in a row), `impact` the moment (s, in the SOURCE) the blow lands, kept as extras.impact (seconds into the cut) so the game can
 * stretch the clip to land with the server's strike. The windows and blow times are the ones scripts/bake-clips.mjs found for the same files.
 * The names are the game's own: Idle / Walk / Run / LookAround are the model library's base clips, the rest are the combat poses of characters/index.ts (Pose)
 * that the axe captain already plays, so one mapping serves both.
 */
export const CLIPS = [
  ['Idle', 'Box Idle.fbx', true, 0, 6.3],
  ['Walk', 'Walking.fbx', true],
  ['Run', 'Fast Run.fbx', true],
  ['LookAround', 'Looking Through Files Low.fbx', true],
  ['Squat', 'Looking Through Files Low.fbx', true, 4.2, 6.0],
  // Sword And Shield Slash.fbx: two cuts, then a leap and a crouching landing.
  ['slash', 'Sword And Shield Slash.fbx', false, 0.3, 1.0, 0.7],
  ['slash2', 'Sword And Shield Slash.fbx', false, 1.0, 1.65, 1.3],
  ['slashJump', 'Sword And Shield Slash.fbx', false, 1.65, 3.5, 2.45],
  ['bayonetStab', 'Bayonet Stab.fbx', false, 0.5, 1.3, 0.95],
  ['daggerStab', 'Double Dagger Stab.fbx', false, 1.05, 2.05, 1.75],
  ['hitReact', 'Hit Reaction.fbx', false, 0, 1.4, 0.2],
  ['reactLarge', 'Standing React Large From Right.fbx', false, 0, 1.77, 0.2],
  ['axeDown', 'Standing Melee Attack Downward.fbx', false, 0.1, 1.4, 0.85],
  ['axeBackhand', 'Standing Melee Attack Backhand.fbx', false, 0.3, 1.9, 1.1],
  ['axeSpin', 'Standing Melee Attack 360 Low.fbx', false, 0.3, 1.8, 1.0],
  ['axeKick', 'Standing Melee Attack Kick Ver. 2.fbx', false, 0.1, 1.15, 0.65],
  ['axeLeap', 'Standing Melee Run Jump Attack.fbx', false, 0.9, 2.5, 1.73],
  ['axeLeap2', 'Standing Melee Run Jump Attack (1).fbx', false, 0.9, 2.5, 1.73],
  ['axeCombo', 'Standing Melee Combo Attack Ver. 1.fbx', false, 1.3, 2.6, 1.93],
  ['axeCombo1b', 'Standing Melee Combo Attack Ver. 1.fbx', false, 2.5, 3.9, 2.93],
  ['axeCombo2a', 'Standing Melee Combo Attack Ver. 2.fbx', false, 0.4, 1.45, 1.0],
  ['axeCombo2b', 'Standing Melee Combo Attack Ver. 2.fbx', false, 1.3, 2.15, 1.67],
  ['axeCombo2c', 'Standing Melee Combo Attack Ver. 2.fbx', false, 2.0, 3.2, 2.63],
  ['axeCombo3a', 'Standing Melee Combo Attack Ver. 3.fbx', false, 0.4, 1.45, 1.03],
  ['axeCombo3b', 'Standing Melee Combo Attack Ver. 3.fbx', false, 1.3, 2.5, 1.77],
];
/** An Unreal-mannequin clip, retargeted by world-space deltas: [name, file, loop, t0, t1, impact]. */
export const MANNEQUIN_CLIPS = [['heavySlash', 'Sword_-_heavy_slash_A.glb', false, 0, 0.73, 0.3]];

// ───────── FBX loading (Node, no DOM) ─────────

const blobs = [];
THREE.TextureLoader.prototype.load = function (url) { const t = new THREE.Texture(); t.userData.url = url; blobs.push(t); return t; };
const sanitize = (n) => THREE.PropertyBinding.sanitizeNodeName(n);
function loadFbx(file) {
  const b = fs.readFileSync(file);
  return new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), '');
}

// ───────── the skin ─────────

function readSkin(file) {
  const root = loadFbx(file);
  root.updateMatrixWorld(true);
  const meshes = [];
  root.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  if (!meshes.length) throw new Error(`${file}: no skinned mesh`);
  let hips = meshes[0].skeleton.bones[0];
  while (hips.parent?.isBone && hips.parent.name === hips.name) hips = hips.parent;   // the skin's bone may be one of the zero-offset clones
  const mapTex = [].concat(meshes[0].material).find((m) => m.map)?.map;
  const png = mapTex?.userData.url ? resolveObjectURL(mapTex.userData.url) : null;
  if (!png) throw new Error(`${file}: no diffuse texture`);
  return { root, meshes, hips, png };
}

const m4 = (m) => Array.from(m.elements);

/**
 * Builds the document: skeleton nodes, one skin + mesh per FBX mesh (vertices baked into the bind pose's space), the diffuse material.
 * `multiMaterial`: every FBX material keeps its own diffuse (a body with skin, clothes and hair on separate textures): one primitive per material group,
 * a texture with alpha (hair cards) cut out (MASK, double-sided), an untextured material its own colour. Otherwise one material wears the first mesh's diffuse.
 */
async function buildDocument(skin, label = 'Paladin', multiMaterial = false) {
  const doc = new Document();
  doc.createBuffer();
  const buffer = doc.getRoot().listBuffers()[0];
  const scene = doc.createScene(label);
  const nodes = new Map(), named = new Map();
  const make = (bone) => {
    const n = doc.createNode(sanitize(bone.name)).setTranslation(bone.position.toArray()).setRotation(bone.quaternion.toArray()).setScale(bone.scale.toArray());
    nodes.set(bone, n); named.set(n.getName(), n);
    // The FBX repeats every limb as three zero-offset same-name children (one per mesh's skin cluster): only the real, differently-named children are bones.
    for (const c of bone.children) if (c.isBone && c.name !== bone.name) n.addChild(make(c));
    return n;
  };
  const rootNode = make(skin.hips);
  scene.addChild(rootNode);

  const tex = doc.createTexture(label.toLowerCase()).setImage(new Uint8Array(await skin.png.arrayBuffer())).setMimeType(skin.png.type || 'image/png');
  const material = doc.createMaterial(label).setBaseColorTexture(tex).setMetallicFactor(0).setRoughnessFactor(0.9);
  // multiMaterial: one glTF material per FBX material (shared between meshes that share it, e.g. hair and beard), textures shared by image.
  const mats = new Map(), texByUrl = new Map();
  const glMaterial = async (m) => {
    if (!multiMaterial) return material;
    if (mats.has(m)) return mats.get(m);
    const g = doc.createMaterial(m.name || label).setMetallicFactor(0).setRoughnessFactor(0.9);
    const url = m.map?.userData.url;
    if (url) {
      let t = texByUrl.get(url);
      if (!t) { const blob = resolveObjectURL(url); t = doc.createTexture(m.name || label).setImage(new Uint8Array(await blob.arrayBuffer())).setMimeType(blob.type || 'image/png'); texByUrl.set(url, t); }
      g.setBaseColorTexture(t);
      if (m.transparent || m.alphaMap) g.setAlphaMode('MASK').setAlphaCutoff(0.5).setDoubleSided(true);
    } else g.setBaseColorFactor([m.color.r, m.color.g, m.color.b, 1]);
    mats.set(m, g); return g;
  };

  for (const sm of skin.meshes) {
    const g = sm.geometry, bind = sm.bindMatrix, nrm = new THREE.Matrix3().getNormalMatrix(bind);
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    const n = pos.count, P = new Float32Array(n * 3), N = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(bind); P.set([v.x, v.y, v.z], i * 3);
      v.fromBufferAttribute(nor, i).applyMatrix3(nrm).normalize(); N.set([v.x, v.y, v.z], i * 3);
    }
    const J = new Uint16Array(n * 4), W = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) { J[i * 4 + k] = si.getComponent(i, k); W[i * 4 + k] = sw.getComponent(i, k); sum += W[i * 4 + k]; }
      if (sum > 0) for (let k = 0; k < 4; k++) W[i * 4 + k] /= sum;
    }
    const acc = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
    const attrs = { POSITION: acc('VEC3', P), NORMAL: acc('VEC3', N), TEXCOORD_0: acc('VEC2', Float32Array.from(uv.array, (x, i) => (i & 1 ? 1 - x : x)))   /* three's V runs up, glTF's down */, JOINTS_0: acc('VEC4', J), WEIGHTS_0: acc('VEC4', W) };
    const prims = [];
    const fbxMats = [].concat(sm.material);
    if (multiMaterial && g.groups.length > 1) {
      // one primitive per material: the group ranges (index or vertex ranges) gathered per material index
      const byMat = new Map();
      for (const gr of g.groups) {
        const list = byMat.get(gr.materialIndex) ?? []; byMat.set(gr.materialIndex, list);
        for (let i = gr.start; i < gr.start + gr.count; i++) list.push(g.index ? g.index.getX(i) : i);
      }
      for (const [mi, list] of byMat) prims.push({ mat: await glMaterial(fbxMats[mi] ?? fbxMats[0]), idx: new Uint32Array(list) });
    } else {
      prims.push({ mat: await glMaterial(fbxMats[0]), idx: g.index ? new Uint32Array(g.index.array) : multiMaterial ? Uint32Array.from({ length: n }, (_, i) => i) : null });
    }
    // the primitives (and their index data) before the skin, the order the single-material build always wrote
    const glPrims = prims.map((pr) => {
      const prim = doc.createPrimitive().setMaterial(pr.mat);
      for (const [k, a] of Object.entries(attrs)) prim.setAttribute(k, a);
      if (pr.idx) prim.setIndices(acc('SCALAR', pr.idx));
      return prim;
    });
    const gl = doc.createSkin(sm.name);
    const ibm = new Float32Array(sm.skeleton.bones.length * 16);
    sm.skeleton.bones.forEach((b, i) => { gl.addJoint(named.get(sanitize(b.name))); ibm.set(m4(sm.skeleton.boneInverses[i]), i * 16); });
    gl.setInverseBindMatrices(acc('MAT4', ibm)).setSkeleton(rootNode);
    const mesh = doc.createMesh(sm.name);
    for (const prim of glPrims) mesh.addPrimitive(prim);
    scene.addChild(doc.createNode(sm.name).setMesh(mesh).setSkin(gl));
    const drift = sm.matrixWorld.elements.reduce((s, e, i) => s + Math.abs(e - bind.elements[i]), 0);
    if (drift > 1e-3) console.warn(`  ! ${sm.name}: matrixWorld differs from bindMatrix by ${drift.toFixed(4)}: the baked vertices may sit off the skeleton`);
  }
  return { doc, nodes, named, rootNode, buffer, scene };
}

// ───────── clips ─────────

/** Track data of an FBX clip: Map<bone name, { q: {times, values}, p: {times, values} }>. */
function fbxTracks(file) {
  const g = loadFbx(file);
  const clip = g.animations[0];
  if (!clip) throw new Error(`${file}: no animation`);
  const bones = new Map(); g.traverse((o) => { if (o.isBone && !bones.has(sanitize(o.name))) bones.set(sanitize(o.name), o); });   // the outermost one is the real bone (see make())
  const t = new Map();
  for (const tr of clip.tracks) {
    const dot = tr.name.lastIndexOf('.'), bone = tr.name.slice(0, dot), prop = tr.name.slice(dot + 1);
    const e = t.get(bone) ?? {}; t.set(bone, e);
    if (prop === 'quaternion') e.q = { times: Array.from(tr.times), values: Array.from(tr.values) };
    else if (prop === 'position') e.p = { times: Array.from(tr.times), values: Array.from(tr.values) };
  }
  return { tracks: t, duration: clip.duration, hipsRestY: bones.get('mixamorigHips')?.position.y ?? 1 };
}


/** Cuts a track to [t0, t1] (keys at the window's edges are interpolated when none falls there) and shifts it to start at 0. `comps` 4 = quaternion (slerp), 3 = vector (lerp). */
function cutTrack(tr, comps, t0, t1) {
  const { times, values } = tr;
  const at = (t) => {
    let i = 0; while (i < times.length - 2 && times[i + 1] <= t) i++;
    const j = Math.min(i + 1, times.length - 1), k = times[j] > times[i] ? Math.min(1, Math.max(0, (t - times[i]) / (times[j] - times[i]))) : 0;
    const a = values.slice(i * comps, i * comps + comps), b = values.slice(j * comps, j * comps + comps);
    if (comps === 4) { const q = new THREE.Quaternion(...a).slerp(new THREE.Quaternion(...b), k); return [q.x, q.y, q.z, q.w]; }
    return a.map((v, c) => v + (b[c] - v) * k);
  };
  const eps = 1e-4, keep = [];
  times.forEach((t, i) => { if (t > t0 + eps && t < t1 - eps) keep.push(i); });
  const outT = [0], outV = [...at(t0)];
  for (const i of keep) { outT.push(times[i] - t0); outV.push(...values.slice(i * comps, i * comps + comps)); }
  outT.push(t1 - t0); outV.push(...at(t1));
  return { times: outT, values: outV };
}

/** One shared input accessor per distinct time array. */
function timeCache(doc, buffer) {
  const cache = new Map();
  return (times) => {
    const key = times.length + ':' + times[0] + ':' + times[times.length - 1];
    let a = cache.get(key);
    if (!a) { a = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(times)).setBuffer(buffer); cache.set(key, a); }
    return a;
  };
}

function addClip(doc, buffer, nodes, name, loop, src, hipsRestY, input, t0 = 0, t1 = src.duration, impact = null, skip = null) {
  const anim = doc.createAnimation(name);
  let channels = 0, speed = 0;
  const target = (bone) => nodes.get(bone);
  for (const [bone, e] of src.tracks) {
    const node = target(bone);
    if (!node || skip?.test(bone)) continue;       // a bone this body does not have (hair, eyes, weapon), or another body's hair / cloak: skipped
    if (e.q) {
      const q = cutTrack(e.q, 4, t0, t1);
      const s = doc.createAnimationSampler().setInput(input(q.times)).setOutput(doc.createAccessor().setType('VEC4').setArray(new Float32Array(q.values)).setBuffer(buffer)).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(s)); channels++;
    }
    if (bone === 'mixamorigHips' && e.p) {
      // Height follows the body's own hips; the clip's net ground travel is measured (its natural speed) and then taken out, so a walk is a cycle on the spot and a lunge
      // returns to where it started, while the sway and the steps inside the clip stay.
      const pc = cutTrack(e.p, 3, t0, t1);
      const k = hipsRestY / src.hipsRestY, v = pc.values, n = v.length / 3, T = pc.times, out = new Float32Array(v.length);
      const dist = Math.hypot((v[(n - 1) * 3] - v[0]) * k, (v[(n - 1) * 3 + 2] - v[2]) * k), dur = T[n - 1] - T[0];
      speed = loop && dur > 0 ? dist / dur : 0;
      for (let i = 0; i < n; i++) {
        const u = dur > 0 ? (T[i] - T[0]) / dur : 0;
        out[i * 3] = (v[i * 3] - v[0] - (v[(n - 1) * 3] - v[0]) * u) * k + hipsRest.x;
        out[i * 3 + 1] = v[i * 3 + 1] * k;
        out[i * 3 + 2] = (v[i * 3 + 2] - v[2] - (v[(n - 1) * 3 + 2] - v[2]) * u) * k + hipsRest.z;
      }
      const s = doc.createAnimationSampler().setInput(input(pc.times)).setOutput(doc.createAccessor().setType('VEC3').setArray(out).setBuffer(buffer)).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath('translation').setSampler(s)); channels++;
    }
  }
  const extras = { loop, speed: Math.round(speed * 10) / 10, duration: Math.round((t1 - t0) * 1000) / 1000 };
  if (impact !== null) extras.impact = Math.round((impact - t0) * 1000) / 1000;
  anim.setExtras(extras);
  return { channels, speed, duration: t1 - t0 };
}
let hipsRest = { x: 0, z: 0 };

// ───────── Unreal mannequin → Mixamo (world-space rotation deltas) ─────────

const MANNEQUIN_BONES = {
  pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', neck_01: 'Neck', Head: 'Head',
  clavicle_l: 'LeftShoulder', upperarm_l: 'LeftArm', lowerarm_l: 'LeftForeArm', hand_l: 'LeftHand',
  clavicle_r: 'RightShoulder', upperarm_r: 'RightArm', lowerarm_r: 'RightForeArm', hand_r: 'RightHand',
  thigh_l: 'LeftUpLeg', calf_l: 'LeftLeg', foot_l: 'LeftFoot', ball_l: 'LeftToeBase',
  thigh_r: 'RightUpLeg', calf_r: 'RightLeg', foot_r: 'RightFoot', ball_r: 'RightToeBase',
};
for (const side of ['l', 'r']) for (const [f, F] of [['index', 'Index'], ['middle', 'Middle'], ['ring', 'Ring'], ['pinky', 'Pinky'], ['thumb', 'Thumb']]) for (let i = 1; i <= 3; i++) MANNEQUIN_BONES[`${f}_0${i}_${side}`] = `${side === 'l' ? 'Left' : 'Right'}Hand${F}${i}`;

/**
 * Samples a glTF clip on an arbitrary skeleton at 30 fps and returns, per mapped bone, the WORLD rotation it plays. The target's rotation is then
 * `parentWorld⁻¹ · (delta · restWorld)` with `delta = animWorld · srcRestWorld⁻¹`: the same swing in world space whatever each bone's own axes are.
 */
async function mannequinTracks(file, targetNodes, targetRestWorld, targetRestPos, hipsRestY) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const d = await io.read(file);
  const anim = d.getRoot().listAnimations()[0];
  const srcNodes = d.getRoot().listNodes();
  const byName = new Map(srcNodes.map((n) => [n.getName(), n]));
  const get = (sampler, t, comps) => {
    const inp = sampler.getInput().getArray(), out = sampler.getOutput().getArray();
    let i = 0; while (i < inp.length - 2 && inp[i + 1] <= t) i++;
    const t0 = inp[i], t1 = inp[Math.min(i + 1, inp.length - 1)], k = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
    const a = out.slice(i * comps, i * comps + comps), b = out.slice(Math.min(i + 1, inp.length - 1) * comps, Math.min(i + 1, inp.length - 1) * comps + comps);
    return { a, b, k };
  };
  const chan = new Map();
  for (const c of anim.listChannels()) chan.set(c.getTargetNode().getName() + '.' + c.getTargetPath(), c.getSampler());
  const duration = Math.max(...anim.listSamplers().map((s) => s.getInput().getArray().at(-1)));
  const fps = 30, frames = Math.max(2, Math.round(duration * fps) + 1), times = Array.from({ length: frames }, (_, i) => Math.min(duration, i / fps));
  // World matrices of the source skeleton: at rest and at each frame.
  const worldAt = (t) => {
    const w = new Map();
    const visit = (n, parent) => {
      const local = new THREE.Matrix4();
      const tr = chan.get(n.getName() + '.translation'), ro = chan.get(n.getName() + '.rotation');
      const p = new THREE.Vector3(...n.getTranslation()), q = new THREE.Quaternion(...n.getRotation()), s = new THREE.Vector3(...n.getScale());
      if (t !== null && tr) { const { a, b, k } = get(tr, t, 3); p.set(a[0], a[1], a[2]).lerp(new THREE.Vector3(b[0], b[1], b[2]), k); }
      if (t !== null && ro) { const { a, b, k } = get(ro, t, 4); q.set(a[0], a[1], a[2], a[3]).slerp(new THREE.Quaternion(b[0], b[1], b[2], b[3]), k); }
      local.compose(p, q, s);
      const world = parent ? parent.clone().multiply(local) : local;
      w.set(n.getName(), world);
      for (const c of n.listChildren()) visit(c, world);
    };
    for (const sc of d.getRoot().listScenes()) for (const c of sc.listChildren()) visit(c, new THREE.Matrix4());
    return w;
  };
  const rest = worldAt(null);
  const srcHips = byName.get('pelvis');
  const out = new Map();
  const tmpP = new THREE.Vector3(), tmpS = new THREE.Vector3(), q = new THREE.Quaternion();
  const rotOf = (m) => { m.decompose(tmpP, q, tmpS); return q.clone(); };
  const restRot = new Map([...rest].map(([k, m]) => [k, rotOf(m)]));
  // The mannequin rests in an A-pose (arms down and out), Mixamo's body in a T-pose. Its rest is the neutral its clips swing from, so the target's arm chain gets the swing that
  // takes its T-pose arms to the same slope: `delta` then starts from arms-down, not arms-out.
  const posOf = (name) => { const e = rest.get(name).elements; return new THREE.Vector3(e[12], e[13], e[14]); };
  const armFix = new Map();
  for (const [side, S] of [['l', 'Left'], ['r', 'Right']]) {
    const dSrc = posOf(`lowerarm_${side}`).sub(posOf(`upperarm_${side}`)).normalize();
    const dTgt = targetRestPos.get(`mixamorig${S}ForeArm`).clone().sub(targetRestPos.get(`mixamorig${S}Arm`)).normalize();
    armFix.set(S, new THREE.Quaternion().setFromUnitVectors(dTgt, dSrc));
  }
  const armSide = (key) => (/^mixamorig(Left|Right)(Arm|ForeArm|Hand)/.exec(key) ?? [])[1] ?? null;
  const frameWorld = times.map((t) => { const w = worldAt(t); return new Map([...w].map(([k, m]) => [k, rotOf(m)])); });
  const hipsY0 = (() => { const w = rest.get('pelvis'); return w.elements[13]; })();
  for (const [sName, tName] of Object.entries(MANNEQUIN_BONES)) {
    const key = 'mixamorig' + tName;
    if (!targetNodes.has(key)) continue;
    const tNode = targetNodes.get(key), parentKey = tNode.getParentNode() && tNode.getParentNode().getName();
    const values = [];
    const fix = armSide(key) ? armFix.get(armSide(key)) : null, tRest = fix ? fix.clone().multiply(targetRestWorld.get(key)) : targetRestWorld.get(key);
    const pRest = parentKey ? targetRestWorld.get(parentKey) : null;
    const tParentRest = pRest && armSide(parentKey) ? armFix.get(armSide(parentKey)).clone().multiply(pRest) : pRest;
    times.forEach((_, f) => {
      const delta = frameWorld[f].get(sName).clone().multiply(restRot.get(sName).clone().invert());
      const aw = delta.multiply(tRest);                         // the target bone's world rotation this frame
      // The parent's world rotation this frame: already computed (parents come first in MANNEQUIN order); the root bone has none.
      const pw = parentKey && out.get(parentKey) ? out.get(parentKey).world[f] : tParentRest;
      const local = pw ? pw.clone().invert().multiply(aw) : aw;
      values.push(local.x, local.y, local.z, local.w);
      (out.get(key) ?? out.set(key, { world: [], values: [], times }).get(key)).world[f] = aw;
    });
    out.get(key).values = values;
  }
  // The pelvis' path in WORLD space (its own local axes are the mannequin's, not ours), scaled to this body by the two rest heights.
  const hipsFrames = times.map((t) => { const e = worldAt(t).get('pelvis').elements; return [e[12], e[13], e[14]]; });
  return { tracks: out, times, hips: hipsFrames, srcHipsY: hipsY0, hipsRestY };
}

// ───────── simplify ─────────

function simplify(doc, target) {
  // hair cards (cut-out, MASK) keep every triangle: collapsing a thin card tears it
  const prims = doc.getRoot().listMeshes().flatMap((m) => m.listPrimitives()).filter((p) => p.getMaterial()?.getAlphaMode() !== 'MASK');
  const count = (p) => p.getIndices().getCount() / 3;
  const total = prims.reduce((s, p) => s + count(p), 0);
  console.log(`  welded: ${total} triangles → target ${target}`);
  for (const p of prims) {
    const I = p.getIndices(), P = p.getAttribute('POSITION'), UV = p.getAttribute('TEXCOORD_0');
    const want = Math.max(150, Math.round(count(p) * target / total));
    if (count(p) <= want) continue;
    const pos = new Float32Array(P.getCount() * 3), uv = new Float32Array(P.getCount() * 2), v = [0, 0, 0], t = [0, 0];
    for (let i = 0; i < P.getCount(); i++) { P.getElement(i, v); pos.set(v, i * 3); if (UV) { UV.getElement(i, t); uv.set(t, i * 2); } }   // an untextured part has no UVs
    // Positions steer the collapse; the UVs keep texture seams from tearing (weight 1.5 per unit of uv, positions in cm).
    const [out] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(I.getArray()), pos, 3, uv, 2, [40, 40], null, want * 3, 0.03, ['LockBorder']);
    p.setIndices(doc.createAccessor().setType('SCALAR').setArray(out).setBuffer(I.getBuffer()));
    console.log(`  ${p.getName() || 'mesh'}: ${count(p)} triangles`);
  }
}

// ───────── main ─────────

/**
 * The whole pipeline for one Mixamo character: skin from `skinFile`, every clip of `clips` / `mannequinClips` (files looked up in `src`), simplified to `triangles`,
 * `texture` px diffuse. `extend(ctx)` runs after the body is simplified and before compression: it may add props (meshes parented to bones) that keep their own detail.
 * `restTracks`: bones a clip does not animate (a cloak, hair) get a constant track in it, so they never keep the last pose of another clip: `true` = the bind pose, or the
 * name of a clip whose first frame they hold (a body whose bind pose has its hair standing up). `foreignSkip`: bones (a regex) whose tracks are taken only from
 * `ownFiles` (the body's own exports): another character's hair chain must not swing this one's.
 */
export async function buildRigged({ foreignSkip = null, ownFiles = [], src = repo, out, label = 'Paladin', skinFile = SKIN_FILE, clips = CLIPS, mannequinClips = MANNEQUIN_CLIPS, triangles = TRIANGLES, texture = TEXTURE, extend = null, restTracks = false, multiMaterial = false }) {
const SRC = resolve(src), OUT = resolve(out);
await MeshoptSimplifier.ready; await MeshoptEncoder.ready;
const skin = readSkin(join(SRC, skinFile));
console.log(`skin: ${skin.meshes.map((m) => `${m.name} (${m.geometry.attributes.position.count / 3 | 0} tris)`).join(', ')}`);
const { doc, nodes, buffer, scene } = await buildDocument(skin, label, multiMaterial);
const byName = new Map([...nodes.values()].map((n) => [n.getName(), n]));
hipsRest = { x: byName.get('mixamorigHips').getTranslation()[0], z: byName.get('mixamorigHips').getTranslation()[2] };
const hipsRestY = byName.get('mixamorigHips').getTranslation()[1];
const input = timeCache(doc, buffer);
// Rest world rotations of this skeleton (for the mannequin retarget).
skin.root.updateMatrixWorld(true);
const restWorld = new Map();
const restPos = new Map();
for (const [bone, n] of nodes) { restWorld.set(n.getName(), bone.getWorldQuaternion(new THREE.Quaternion())); restPos.set(n.getName(), bone.getWorldPosition(new THREE.Vector3())); }
for (const [name, file, loop, w0, w1, imp] of clips) {
  const path = join(SRC, file);
  if (!fs.existsSync(path)) { console.warn(`  - ${name}: ${file} not found, skipped`); continue; }
  const src = fbxTracks(path);
  const r = addClip(doc, buffer, byName, name, loop, src, hipsRestY, input, w0 ?? 0, w1 ?? src.duration, imp ?? null, ownFiles.includes(file) ? null : foreignSkip);
  console.log(`clip ${name.padEnd(12)} ${r.duration.toFixed(2).padStart(5)}s  ${String(r.channels).padStart(3)} channels  ${r.speed ? `speed ${(r.speed).toFixed(0)} cm/s` : 'in place'}   ← ${file}`);
}
for (const [name, file, loop, , , imp] of mannequinClips) {
  const path = join(SRC, file);
  if (!fs.existsSync(path)) { console.warn(`  - ${name}: ${file} not found, skipped`); continue; }
  const m = await mannequinTracks(path, byName, restWorld, restPos, hipsRestY);
  const anim = doc.createAnimation(name);
  const inAcc = doc.createAccessor().setType('SCALAR').setArray(new Float32Array(m.times)).setBuffer(buffer);
  for (const [key, e] of m.tracks) {
    const s = doc.createAnimationSampler().setInput(inAcc).setOutput(doc.createAccessor().setType('VEC4').setArray(new Float32Array(e.values)).setBuffer(buffer)).setInterpolation('LINEAR');
    anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(byName.get(key)).setTargetPath('rotation').setSampler(s));
  }
  const k = hipsRestY / m.srcHipsY, h = m.hips, out = new Float32Array(h.length * 3);
  const last = h.length - 1;
  h.forEach((p, i) => { const u = last > 0 ? i / last : 0; out.set([(p[0] - h[0][0] - (h[last][0] - h[0][0]) * u) * k + hipsRest.x, p[1] * k, (p[2] - h[0][2] - (h[last][2] - h[0][2]) * u) * k + hipsRest.z], i * 3); });
  const s = doc.createAnimationSampler().setInput(inAcc).setOutput(doc.createAccessor().setType('VEC3').setArray(out).setBuffer(buffer)).setInterpolation('LINEAR');
  anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(byName.get('mixamorigHips')).setTargetPath('translation').setSampler(s));
  anim.setExtras({ loop, speed: 0, duration: Math.round(m.times.at(-1) * 1000) / 1000, ...(imp != null ? { impact: imp } : {}) });
  console.log(`clip ${name.padEnd(12)} ${m.times.at(-1).toFixed(2).padStart(5)}s  ${m.tracks.size + 1} channels  (Unreal mannequin retarget)   ← ${file}`);
}

if (restTracks) addRestTracks(doc, buffer, byName, typeof restTracks === 'string' ? restTracks : null);
await doc.transform(weld({ tolerance: 0.0001 }), dedup(), prune());
simplify(doc, triangles);
if (extend) await extend({ doc, buffer, scene, byName, restWorld, restPos, hipsRestY });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
await doc.transform(prune(), resample({ tolerance: 0.0005 }), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [texture, texture], quality: 85 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
fs.mkdirSync(dirname(OUT), { recursive: true });
await io.write(OUT, doc);
console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1048576).toFixed(2)} MB)`);
}

/** Bones no channel of a clip drives get two keys of a held rotation in it (see buildRigged's restTracks): the first frame of `fromClip`, else the bind pose. */
function addRestTracks(doc, buffer, byName, fromClip) {
  const isBone = (n) => n.getName().startsWith('mixamorig');
  const held = new Map();
  const from = fromClip && doc.getRoot().listAnimations().find((a) => a.getName() === fromClip);
  if (from) for (const c of from.listChannels()) if (c.getTargetPath() === 'rotation') held.set(c.getTargetNode(), Array.from(c.getSampler().getOutput().getArray().slice(0, 4)));
  for (const anim of doc.getRoot().listAnimations()) {
    const driven = new Set(anim.listChannels().filter((c) => c.getTargetPath() === 'rotation').map((c) => c.getTargetNode()));
    const d = anim.getExtras().duration ?? 1;
    const input = doc.createAccessor().setType('SCALAR').setArray(new Float32Array([0, d])).setBuffer(buffer);
    for (const node of byName.values()) {
      if (!isBone(node) || driven.has(node)) continue;
      const q = held.get(node) ?? node.getRotation();
      const s = doc.createAnimationSampler().setInput(input).setOutput(doc.createAccessor().setType('VEC4').setArray(new Float32Array([...q, ...q])).setBuffer(buffer)).setInterpolation('LINEAR');
      anim.addSampler(s).addChannel(doc.createAnimationChannel().setTargetNode(node).setTargetPath('rotation').setSampler(s));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildRigged({ src: process.argv[2] ?? repo, out: process.argv[3] ?? join(repo, 'packages/client/public/models/world/characters/paladin.glb') });
}
