// Builds the Void Pirate (the hand of every ship's NPC crew: deck hands, the guards of a boarding fight, the boarders of a seize) from the Mixamo FBX exports in the
// repository root, with the Dwarven Sword: one web-ready GLB with the skinned body, the sword and every animation baked in.
//
//   cd tools/ships && npm install        # once: this script shares that folder's node_modules (see ../models/node_modules link)
//   node tools/models/build-voidpirate.mjs [sourceDir=<repo root>] [outFile=packages/client/public/models/world/characters/voidpirate.glb] [sword=<dir holding model.dae + textures/>]
//
// Inputs:
//   * the SKIN and its own two clips: `Kneel.fbx` and `Working On Device.fbx` (Mixamo "with skin", the VoidPirate: one mesh, 76 bones with a cloak and hair chain).
//     They make the repair: KneelDown (stand → one knee), Repair (the crouched work at a device, looped), KneelUp (back on its feet).
//   * every clip the Paladin has (build-paladin.mjs CLIPS / MANNEQUIN_CLIPS), retargeted the same way: same names, so characters/paladin-motion.ts drives both.
//   * the sword: fantasy-sword-dwarven.zip unpacked (source/model.zip → model/model.dae, an Assimp Collada export: blade along +X, edges along Y, flat along Z;
//     pommel at x ≈ -880, grip -750..-330, crossguard -230..30, tip 2236). Read directly (no DOM in Node), welded into two props:
//       Prop_SwordHand under mixamorigRightHand: held where the Paladin's own sword joint sits (inside the fist, blade out of the thumb side, edges along the knuckles);
//       Prop_SwordHip under mixamorigHips: sheathed at the left hip, hilt forward, blade down and back.
//     The game shows one or the other (characters/model-character.ts): in hand while fighting, at the hip otherwise. Neither counts toward the model's measured size.
//   * fishing: `Fishing Cast.fbx` (swing back, cast at ~1.5-2.2 s, then hold and reel in) and `Fishing Idle.fbx` (the two-handed hold, looped), both the VoidPirate's own,
//     and `fishing_rod.glb` (Sketchfab, Z up: the rod along its local +Z from the butt at 0 to the tip at 2.02, the hook on a line hanging 1.9 from the tip):
//       Prop_Rod under mixamorigRightHand, gripped above the reel the way the sword is gripped (tip out of the thumb side);
//       Prop_RodLine under Prop_Rod at the tip: a pivot holding the line and hook (Prop_RodLineMesh), hanging along -Y; the game keeps it plumb, whatever the rod does.
//     Shown only while fishing.
import fs from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import * as THREE from 'three';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { buildRigged, CLIPS, MANNEQUIN_CLIPS } from './build-paladin.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');
const SRC = resolve(process.argv[2] ?? repo);
const OUT = resolve(process.argv[3] ?? join(repo, 'packages/client/public/models/world/characters/voidpirate.glb'));

/** The pirate's own clips: [name, file, loop, t0, t1]. Kneel.fbx: stands to 1.8 s, goes down to one knee by 3.3, holds, rises from 6.3 to 8.2. */
export const OWN_CLIPS = [
  ['KneelDown', 'Kneel.fbx', false, 1.8, 3.4],
  ['Repair', 'Working On Device.fbx', true, 0, 6.43],
  ['KneelUp', 'Kneel.fbx', false, 6.2, 8.4],
  ['Kneel', 'Kneel.fbx', false, 0, 10.8],
  ['FishCast', 'Fishing Cast.fbx', false, 0, 8.77],
  ['FishIdle', 'Fishing Idle.fbx', true, 0, 3.53],
];

/** Where the sword comes from: an unpacked folder, or the zip in the repository root (unpacked to a temporary folder). */
function swordDir() {
  if (process.argv[4]) return resolve(process.argv[4]);
  const zip = join(SRC, 'fantasy-sword-dwarven.zip');
  if (!fs.existsSync(zip)) return null;
  const tmp = fs.mkdtempSync(join(os.tmpdir(), 'sword-'));
  execFileSync('unzip', ['-q', '-o', zip, '-d', tmp]);
  execFileSync('unzip', ['-q', '-o', join(tmp, 'source/model.zip'), '-d', join(tmp, 'source')]);
  return join(tmp, 'source/model');
}

/** The Collada mesh: positions, normals, uvs and triangles (all inputs share one index, offset 0). */
function readDae(file) {
  const s = fs.readFileSync(file, 'utf8');
  const arr = (id) => { const m = new RegExp(`<float_array id="${id}"[^>]*>([^<]*)<`).exec(s); return Float32Array.from(m[1].trim().split(/\s+/).map(Number)); };
  const P = arr('meshId0-positions-array'), N = arr('meshId0-normals-array'), T = arr('meshId0-tex0-array');
  const vc = /<vcount>([^<]*)</.exec(s)[1].trim().split(/\s+/).map(Number);
  const p = /<p>([^<]*)</.exec(s)[1].trim().split(/\s+/).map(Number);
  const idx = []; let k = 0;
  for (const n of vc) { for (let i = 1; i < n - 1; i++) idx.push(p[k], p[k + i], p[k + i + 1]); k += n; }
  const uvStride = T.length / (P.length / 3);
  return { P, N, T, uvStride, idx: Uint32Array.from(idx) };
}

/** Sword units: the hand's grip centre (just under the guard) and the overall length. */
const GRIP_X = -440, SWORD_LEN = 3116;
/** Sword length as a share of the body's height: a one-handed blade a little under half the figure. */
const SWORD_SHARE = 0.46;

async function addSword({ doc, buffer, scene, byName, restPos }) {
  const dir = swordDir();
  if (!dir) { console.warn('  - sword: fantasy-sword-dwarven.zip not found, built without it'); return; }
  const d = readDae(join(dir, 'model.dae'));
  const tex = (n) => { const f = ['jpg', 'jpeg', 'png'].map((e) => join(dir, 'textures', `Dwarven_Sword_${n}.${e}`)).find((f) => fs.existsSync(f)); return f ?? null; };
  const height = restPos.get('mixamorigHeadTop_End')?.y ?? 65;
  const s = height * SWORD_SHARE / SWORD_LEN;

  // Material: the albedo, and metal (B) / roughness (G) packed from the two greyscale maps; everything else stays out (the figure is small on screen).
  const albedo = await sharp(tex('albedo')).resize(512, 512).png().toBuffer();
  const rough = await sharp(tex('roughness')).resize(256, 256).greyscale().raw().toBuffer();
  const metal = await sharp(tex('metallic')).resize(256, 256).greyscale().raw().toBuffer();
  const mr = Buffer.alloc(256 * 256 * 3);
  for (let i = 0; i < 256 * 256; i++) { mr[i * 3] = 255; mr[i * 3 + 1] = rough[i]; mr[i * 3 + 2] = metal[i]; }
  const mrPng = await sharp(mr, { raw: { width: 256, height: 256, channels: 3 } }).png().toBuffer();
  const material = doc.createMaterial('DwarvenSword')
    .setBaseColorTexture(doc.createTexture('sword').setImage(new Uint8Array(albedo)).setMimeType('image/png'))
    .setMetallicRoughnessTexture(doc.createTexture('sword_mr').setImage(new Uint8Array(mrPng)).setMimeType('image/png'))
    .setMetallicFactor(1).setRoughnessFactor(1);

  /** The sword's mesh baked into a bone's space: `basis` takes sword X (blade), Y (edges), Z (flat) to the bone's axes; `at` is where the grip centre goes. */
  const place = (name, boneName, basis, at) => {
    const n = d.P.length / 3, P = new Float32Array(n * 3), N = new Float32Array(n * 3), UV = new Float32Array(n * 2);
    const v = new THREE.Vector3(), m = new THREE.Matrix4().makeBasis(...basis);
    for (let i = 0; i < n; i++) {
      v.set((d.P[i * 3] - GRIP_X) * s, d.P[i * 3 + 1] * s, d.P[i * 3 + 2] * s).applyMatrix4(m).add(at); P.set([v.x, v.y, v.z], i * 3);
      v.set(d.N[i * 3], d.N[i * 3 + 1], d.N[i * 3 + 2]).applyMatrix4(m).normalize(); N.set([v.x, v.y, v.z], i * 3);
      UV[i * 2] = d.T[i * d.uvStride]; UV[i * 2 + 1] = 1 - d.T[i * d.uvStride + 1];   // Collada's V runs up, glTF's down
    }
    const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer);
    const prim = doc.createPrimitive().setMaterial(material).setAttribute('POSITION', acc('VEC3', P)).setAttribute('NORMAL', acc('VEC3', N)).setAttribute('TEXCOORD_0', acc('VEC2', UV)).setIndices(acc('SCALAR', d.idx));
    const node = doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim));
    byName.get(boneName).addChild(node);
    return node;
  };
  const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);

  // In the hand. The Paladin's sword joint sits at (-0.8, 8.0, 2.8) in its right hand's space, whose middle knuckle is 9.70 along +Y: scaled to this hand.
  const knuckle = restPos.get('mixamorigRightHandMiddle1').clone().sub(restPos.get('mixamorigRightHand')).length();
  const k = knuckle / 9.70;
  place('Prop_SwordHand', 'mixamorigRightHand', [X, Y, Z], new THREE.Vector3(-0.8 * k, 8.0 * k, 2.8 * k));

  // At the hip (Hips space: rest rotation identity, so +X is the figure's left, +Y up, +Z its front): hilt up and forward of the left hip, blade down and back, flat against the leg.
  const hips = restPos.get('mixamorigHips'), upLeg = restPos.get('mixamorigLeftUpLeg');
  const blade = new THREE.Vector3(0.18, -0.64, -0.75).normalize();
  const flat = new THREE.Vector3(1, 0.2, 0).sub(blade.clone().multiplyScalar(blade.dot(new THREE.Vector3(1, 0.2, 0)))).normalize();   // faces out from the leg
  const edges = new THREE.Vector3().crossVectors(flat, blade).normalize();
  const side = (upLeg.x - hips.x) * 2.3;
  place('Prop_SwordHip', 'mixamorigHips', [blade, edges, flat], new THREE.Vector3(side, height * 0.03, height * 0.035));
  console.log(`sword: ${d.idx.length / 3} triangles, ${(SWORD_LEN * s).toFixed(1)} units long (body ${height.toFixed(1)}), in the right hand and at the left hip`);
  void scene;
  await addRod({ doc, buffer, byName, restPos, height });
}

/** Rod length as a share of the body's height, and where along it (0 = butt, 1 = tip) the right hand grips, just above the reel. */
const ROD_SHARE = 0.95, ROD_GRIP = 0.22;

async function addRod({ doc, buffer, byName, restPos, height }) {
  const file = join(SRC, 'fishing_rod.glb');
  if (!fs.existsSync(file)) { console.warn('  - rod: fishing_rod.glb not found, built without it'); return; }
  const src = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(file);
  const node = (n) => src.getRoot().listNodes().find((x) => x.getName() === n);
  const local = (n) => new THREE.Matrix4().compose(new THREE.Vector3(...n.getTranslation()), new THREE.Quaternion(...n.getRotation()), new THREE.Vector3(...n.getScale()));
  const rodMesh = node('fishing_rod_0').getMesh().listPrimitives()[0], hookMesh = node('fishing_rod_hook_0').getMesh().listPrimitives()[0];
  const zs = []; for (let i = 0; i < rodMesh.getAttribute('POSITION').getCount(); i++) zs.push(rodMesh.getAttribute('POSITION').getElement(i, [])[2]);
  const z0 = Math.min(...zs), z1 = Math.max(...zs), s = height * ROD_SHARE / (z1 - z0);

  const srcTex = src.getRoot().listTextures()[0];
  const material = doc.createMaterial('FishingRod').setMetallicFactor(0).setRoughnessFactor(0.8);
  if (srcTex) material.setBaseColorTexture(doc.createTexture('rod').setImage(srcTex.getImage()).setMimeType(srcTex.getMimeType()));

  /** One prim from a source prim, every position and normal through `m` (a Matrix4) and the scale. */
  const copy = (prim, m) => {
    const P = prim.getAttribute('POSITION'), Nn = prim.getAttribute('NORMAL'), T = prim.getAttribute('TEXCOORD_0'), n = P.getCount();
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < n; i++) {
      v.fromArray(P.getElement(i, [])).applyMatrix4(m); pos.set([v.x, v.y, v.z], i * 3);
      if (Nn) { v.fromArray(Nn.getElement(i, [])).applyMatrix3(nm).normalize(); nor.set([v.x, v.y, v.z], i * 3); }
    }
    const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer);
    const out = doc.createPrimitive().setMaterial(material).setAttribute('POSITION', acc('VEC3', pos));
    if (Nn) out.setAttribute('NORMAL', acc('VEC3', nor));
    if (T) out.setAttribute('TEXCOORD_0', acc('VEC2', new Float32Array(T.getArray())));
    if (prim.getIndices()) out.setIndices(acc('SCALAR', new Uint32Array(prim.getIndices().getArray())));
    return out;
  };

  // The rod in the right hand's space. In the fishing clips the hand's fingers (+Y) point out ahead and its thumb side (+X) up, so the rod (+Z, butt → tip) runs
  // between the two: forward and some 37° up, out over the water. The grip point is where the sword's grip is.
  const knuckle = restPos.get('mixamorigRightHandMiddle1').clone().sub(restPos.get('mixamorigRightHand')).length(), k = knuckle / 9.70;
  const grip = new THREE.Vector3(-0.8 * k, 8.0 * k, 2.8 * k);
  const along = new THREE.Vector3(0.6, 0.8, 0).normalize(), across = new THREE.Vector3(0, 0, 1);
  const basis = new THREE.Matrix4().makeBasis(across, new THREE.Vector3().crossVectors(along, across), along);   // rod x → hand z, rod z → `along`
  const gz = z0 + (z1 - z0) * ROD_GRIP;
  const rodM = new THREE.Matrix4().makeTranslation(grip.x, grip.y, grip.z).multiply(basis).multiply(new THREE.Matrix4().makeScale(s, s, s)).multiply(new THREE.Matrix4().makeTranslation(0, 0, -gz));
  const rod = doc.createNode('Prop_Rod').setMesh(doc.createMesh('Prop_Rod').addPrimitive(copy(rodMesh, rodM)));
  byName.get('mixamorigRightHand').addChild(rod);

  // The line and hook: from the hook node's own space (Root frame, Z up) to a frame with the line's top at the origin, hanging along -Y.
  const hookM = local(node('fishing_rod_hook')), top = new THREE.Vector3().applyMatrix4(hookM);
  const zUpToYUp = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0));
  const lineM = new THREE.Matrix4().makeScale(s, s, s).multiply(zUpToYUp).multiply(new THREE.Matrix4().makeTranslation(-top.x, -top.y, -top.z)).multiply(hookM);
  const tip = new THREE.Vector3(0, 0, z1).applyMatrix4(rodM);
  // A bare pivot at the tip (the game turns it plumb) holding the line's mesh: compression folds offsets into the MESH node's transform, so that one must not be turned.
  const pivot = doc.createNode('Prop_RodLine').setTranslation(tip.toArray());
  pivot.addChild(doc.createNode('Prop_RodLineMesh').setMesh(doc.createMesh('Prop_RodLineMesh').addPrimitive(copy(hookMesh, lineM))));
  rod.addChild(pivot);
  console.log(`rod: ${(z1 - z0) * s | 0} units long, line ${(1.91 * s) | 0}, in the right hand`);
}

await buildRigged({
  src: SRC, out: OUT, label: 'VoidPirate', skinFile: 'Kneel.fbx',
  clips: [...OWN_CLIPS, ...CLIPS], mannequinClips: MANNEQUIN_CLIPS,
  triangles: 9000, texture: 1024, restTracks: 'Kneel', extend: addSword,
  foreignSkip: /Hair|Cloak/, ownFiles: ['Kneel.fbx', 'Working On Device.fbx', 'Fishing Cast.fbx', 'Fishing Idle.fbx'],   // hair and cloak hang as she stands at the start of Kneel (her bind pose has the hair straight up)
});
