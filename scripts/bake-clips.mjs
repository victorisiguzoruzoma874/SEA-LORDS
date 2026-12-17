#!/usr/bin/env node
// Offline clip baker (Node only). Reads Mixamo FBX animations from the repository root and writes
//   packages/client/src/world/characters/clip-data.ts
// Run from the repo root:   node scripts/bake-clips.mjs [--check | --only <id>]
// The FBX files are inputs only (git-excluded); no mesh, skeleton or texture is stored or shipped, just the baked motion.
//
// What is baked. Each clip is cut to a window, resampled at a fixed rate and expressed in the vocabulary of the game's own pose
// system (characters/poses.ts PoseState), so it plays on every body build: the pelvis path, torso rotations, hand and foot
// targets, elbow and knee poles, and the direction of a held weapon. Everything is normalised by the clip's leg length
// (hip joint to ankle in the T-pose), so the runtime scales it to the figure. The pelvis is the midpoint of the two hip joints, so
// the legs reach exactly as far as in the source whatever the rig's pelvis bone does. Rotations are world-space deltas from the
// T-pose (a Mixamo skeleton in its rest pose stands upright, as the game's rig does), so no rig-specific axes leak through.
//
// Frame layout (numbers per frame, in this order):
//   0..2    hip-joint midpoint: x, y, z (leg lengths; y = height above the standing ankle height)
//   3..6    pelvis rotation (quaternion x y z w, world)
//   7..10   spine rotation, relative to the pelvis
//   11..14  chest rotation, relative to the spine
//   15..18  head rotation, relative to the chest
//   19..21  left wrist relative to the left shoulder, in chest axes, in arm lengths (shoulder -> wrist)
//   22..24  left elbow pole: unit direction of the elbow off the shoulder-wrist line, in chest axes
//   25..30  right wrist, right elbow pole (same)
//   31..33  left ankle: x, y, z in leg lengths (y = height above the standing ankle height)
//   34..36  left knee pole (unit, world)         37  left foot pitch (rad, + = toes down, relative to the standing foot)
//   38..44  right ankle, knee pole, foot pitch
//   45..50  held weapon (right hand): direction and back-edge direction (unit, world); zeros when the clip holds nothing
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { FbxClip } from './lib/fbx-clip.mjs';
import { GlbClip } from './lib/glb-clip.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, '..');
const OUT = path.join(ROOT, 'packages/client/src/world/characters/clip-data.ts');
const BAKE_DATE = '2026-12-16';
const args = process.argv.slice(2);

/**
 * The clips. t0..t1 = window (s) of the source clip; fps = resampling rate; loop = the window is one seamless cycle (the last frame
 * is dropped, it repeats the first); impact = time (s) of the blow / shot inside the window, for one-shots;
 * drift = the clip carries root motion (it travels while it loops): the straight-line travel of the pelvis is removed so it stays in place;
 * prop = how the right-hand weapon direction is read: 'blade' (thumb axis of the hand, back edge = palm normal).
 */
export const SPECS = [
  { id: 'idle', file: 'Standing Idle 03.fbx', t0: 0, t1: 11.4, fps: 10, loop: true },          // the fidget: hands and shoulders keep moving
  { id: 'idleCalm', file: 'Standing Idle.fbx', t0: 0, t1: 6, fps: 10, loop: true },           // the calm stand every idle starts with
  { id: 'tread', file: 'Treading Water.fbx', t0: 0, t1: 3.0, fps: 12, loop: true },
  { id: 'swim', file: 'Swimming.fbx', t0: 0, t1: 4.5333, fps: 20, loop: true, drift: true },
  // The fast crawl (tiffany_cox_swim_sprint.glb, Unreal-style rig with numbered bone names, 1.3 s): played above the swim speed (poses.ts sprintSwim).
  { id: 'swimSprint', file: 'tiffany_cox_swim_sprint.glb', t0: 0, t1: 1.3, fps: 30, loop: true, drift: true, restTilt: -Math.PI / 2 },
  { id: 'slashOut', file: 'Stable Sword Outward Slash.fbx', t0: 0.35, t1: 1.75, fps: 30, loop: false, impact: 0.9, prop: 'blade' },
  { id: 'slashIn', file: 'Stable Sword Inward Slash.fbx', t0: 0.7, t1: 1.9, fps: 30, loop: false, impact: 1.15, prop: 'blade' },
  // Great Sword Slash.fbx holds three cuts in a row (blows near 0.8 s, 1.7 s and 2.6 s) and travels forward; the middle one is the third step of the combo.
  { id: 'slashGreat', file: 'Great Sword Slash.fbx', t0: 1.3, t1: 2.5, fps: 30, loop: false, impact: 1.7, prop: 'blade', drift: true },
  // Great Sword Casting.fbx: a rising two-handed overhead blow that drops into a kneeling slam (blow at ~2.3 s) and stands again: the combo's heavy fourth step.
  { id: 'slashSlam', file: 'Great Sword Casting.fbx', t0: 1.8, t1: 4.3, fps: 24, loop: false, impact: 2.3, prop: 'blade' },
  // The hop (jump.ts / figure.ts jump): Jump.fbx is a standing jump forward; its travel is removed (the body is lifted by the figure's root, see applyClip `grounded`).
  { id: 'jump', file: 'Jump.fbx', t0: 0, t1: 0.87, fps: 30, loop: false, drift: true },
  // Putting a weapon away. `gripNear`: the instant the right hand is nearest that hip joint is the moment the weapon is in (or out of) its
  // sheath; stored as `impact`. Drawing plays the same clip backwards.
  { id: 'sheatheSword', file: 'Sheathing Sword.fbx', t0: 0, t1: 1.67, fps: 30, loop: false, prop: 'blade', gripNear: 'LeftUpLeg' },
  // Melee guard: the body rocking back as a heavy blow lands on a raised guard (the blow lands near 0.15 s).
  { id: 'blockReact', file: 'Standing Block React Large.fbx', t0: 0, t1: 1.33, fps: 30, loop: false, impact: 0.15 },
  // The axe fighter's swings (Standing Melee *.fbx, 30 fps; blows found from the speed of the axe head). Each combo file holds several cuts in a row: they are cut apart
  // (wind-up, blow, follow-through) so that one press plays one cut and the next press plays the next, which makes the chain a combo. The blade follows the axe handle.
  { id: 'axeC2a', file: 'Standing Melee Combo Attack Ver. 2.fbx', t0: 0.4, t1: 1.45, fps: 30, loop: false, impact: 1.0, prop: 'blade' },
  { id: 'axeC2b', file: 'Standing Melee Combo Attack Ver. 2.fbx', t0: 1.3, t1: 2.15, fps: 30, loop: false, impact: 1.67, prop: 'blade' },
  { id: 'axeC2c', file: 'Standing Melee Combo Attack Ver. 2.fbx', t0: 2.0, t1: 3.2, fps: 30, loop: false, impact: 2.63, prop: 'blade' },
  { id: 'axeC3a', file: 'Standing Melee Combo Attack Ver. 3.fbx', t0: 0.4, t1: 1.45, fps: 30, loop: false, impact: 1.03, prop: 'blade' },
  { id: 'axeC3b', file: 'Standing Melee Combo Attack Ver. 3.fbx', t0: 1.3, t1: 2.5, fps: 30, loop: false, impact: 1.77, prop: 'blade' },
  { id: 'axeC1a', file: 'Standing Melee Combo Attack Ver. 1.fbx', t0: 1.3, t1: 2.6, fps: 30, loop: false, impact: 1.93, prop: 'blade', drift: true },
  { id: 'axeC1b', file: 'Standing Melee Combo Attack Ver. 1.fbx', t0: 2.5, t1: 3.9, fps: 30, loop: false, impact: 2.93, prop: 'blade', drift: true },
  { id: 'axeBackhand', file: 'Standing Melee Attack Backhand.fbx', t0: 0.3, t1: 1.9, fps: 30, loop: false, impact: 1.1, prop: 'blade' },
  { id: 'axeDown', file: 'Standing Melee Attack Downward.fbx', t0: 0.1, t1: 1.4, fps: 30, loop: false, impact: 0.85, prop: 'blade' },
  { id: 'axeSpin', file: 'Standing Melee Attack 360 Low.fbx', t0: 0.3, t1: 1.8, fps: 30, loop: false, impact: 1.0, prop: 'blade' },
  { id: 'axeKick', file: 'Standing Melee Attack Kick Ver. 2.fbx', t0: 0.1, t1: 1.15, fps: 30, loop: false, impact: 0.65, prop: 'blade' },
  { id: 'axeLeap', file: 'Standing Melee Run Jump Attack.fbx', t0: 0.9, t1: 2.5, fps: 30, loop: false, impact: 1.73, prop: 'blade', drift: true },
  { id: 'axeTaunt', file: 'Standing Taunt Chest Thump.fbx', t0: 0, t1: 2.83, fps: 30, loop: false, impact: 0.7 },
  // Sword_-_heavy_slash_A.glb (Unreal-style rig, metres): a crouching wind-up (0 - 0.35 s), then a fast two-step lunging cut (the hand peaks near 33 m/s at ~0.43 s) and a hold; the pelvis travels ~1.3 m, removed by `drift`, and the body ends ~130 deg round, turned back by `settleFrom`.
  // Crouched over a stack of papers, rummaging: two seconds of the held squat (the clip stands up at both ends and its hands wander, so it does not loop: poses.ts repair plays it back and forth), used by the deck crew to repair: legs and torso play, the arms swing the hammer.
  { id: 'squatFiles', file: 'Looking Through Files Low.fbx', t0: 4, t1: 6, fps: 10, loop: false },
  // Standing with the arms out in front, holding a box: the stance at the ship's wheel (poses.ts helm: legs, hips, torso and head from the clip, the hands on the rim).
  { id: 'boxIdle', file: 'Box Idle.fbx', t0: 0, t1: 6.3, fps: 10, loop: true },
  { id: 'slashHeavy', file: 'Sword_-_heavy_slash_A.glb', t0: 0, t1: 0.7333, fps: 30, loop: false, impact: 0.43, prop: 'blade', drift: true, settleFrom: 0.5 },
  { id: 'axeReact', file: 'Standing React Large From Right.fbx', t0: 0, t1: 1.77, fps: 30, loop: false, impact: 0.2 },
  // Boarding-fight crew (the ship-to-ship boarding fight): the stabber's thrusts, and the small hit reaction. Hit Reaction.fbx is a 1.6 s flinch (the hit lands ~0.2 s in); a large
  // reaction needs no new clip, 'axeReact' (Standing React Large From Right.fbx) is it. Bayonet Stab.fbx holds three thrusts (~0.4 s, ~0.95 s, ~1.5 s): the middle, strongest one is cut out
  // between two rests of the hands. Double Dagger Stab.fbx holds a flurry (~0.5 s, the spike at ~1.13 s, a last thrust at ~1.75 s): cut so the second thrust lands the blow with the first as its lead-in.
  { id: 'bayonetStab', file: 'Bayonet Stab.fbx', t0: 0.5, t1: 1.3, fps: 30, loop: false, impact: 0.95, prop: 'blade' },
  { id: 'daggerStab', file: 'Double Dagger Stab.fbx', t0: 1.05, t1: 2.05, fps: 30, loop: false, impact: 1.75, prop: 'blade' },
  { id: 'hitReact', file: 'Hit Reaction.fbx', t0: 0, t1: 1.4, fps: 30, loop: false, impact: 0.2 },
];
export const STRIDE = 51;

// Bone names of the two skeletons the baker reads: Mixamo (FBX) and the Unreal-style rig of the .glb animations (bone_l / bone_r).
const UE = { Hips: 'pelvis', Spine1: 'spine_02', Spine2: 'spine_03', Head: 'Head', LeftArm: 'upperarm_l', LeftForeArm: 'lowerarm_l', LeftHand: 'hand_l', RightArm: 'upperarm_r', RightForeArm: 'lowerarm_r', RightHand: 'hand_r',
  LeftUpLeg: 'thigh_l', LeftLeg: 'calf_l', LeftFoot: 'foot_l', LeftToeBase: 'ball_l', RightUpLeg: 'thigh_r', RightLeg: 'calf_r', RightFoot: 'foot_r', RightToeBase: 'ball_r' };
const J = (c, n) => c.find(c instanceof GlbClip ? new RegExp(`^${UE[n]}(_\\d+)?$`, 'i') : new RegExp(`^mixamorig${n}$`));
/** .glb sources are parsed asynchronously: loaded up front, then read like an FBX. */
const GLB = new Map();
const M4 = (a) => new THREE.Matrix4().fromArray(a);
const posOf = (a) => new THREE.Vector3(a[12], a[13], a[14]);
const rotOf = (a) => { const q = new THREE.Quaternion(); M4(a).decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };
const delta = (W, R, i) => rotOf(W[i]).multiply(rotOf(R[i]).invert());     // world rotation of bone i relative to its T-pose
const perp = (v, axis) => v.clone().addScaledVector(axis, -v.dot(axis));

function bake(spec0) {
  const c = spec0.file.endsWith('.glb') ? GLB.get(spec0.file) : new FbxClip(path.join(ROOT, spec0.file));
  const spec = { ...spec0 };
  const id = Object.fromEntries(['Hips', 'Spine1', 'Spine2', 'Head', 'LeftArm', 'LeftForeArm', 'LeftHand', 'RightArm', 'RightForeArm', 'RightHand', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'].map((n) => [n, J(c, n)]));
  // `restTilt`: the file's default pose is not an upright T-pose (tiffany_cox_swim_sprint.glb is saved lying in its first swim frame): read the rest pose as turned by this angle about X, so the
  // joint deltas, the leg unit and the arm unit are measured against an upright body (-PI/2 turns a prone, head-forward body back up).
  const R = spec.restTilt ? c.rest.map((a) => Array.from(new THREE.Matrix4().makeRotationX(spec.restTilt).multiply(M4(a)).elements)) : c.rest;
  if (spec.gripNear) {
    let best = Infinity;
    for (let t = spec.t0; t <= spec.t1 + 1e-9; t += 1 / 60) { const W = c.world(Math.min(t, c.duration - 1e-3)), d = posOf(W[id.RightHand]).distanceTo(posOf(W[id[spec.gripNear]])); if (d < best) { best = d; spec.impact = t; } }
  }
  // Rest proportions (cm): leg unit = hips bone height - ankle height; arm unit = shoulder -> elbow -> wrist.
  const ankleY0 = (R[id.LeftFoot][13] + R[id.RightFoot][13]) / 2, hipJointY0 = (R[id.LeftUpLeg][13] + R[id.RightUpLeg][13]) / 2;
  const Lc = hipJointY0 - ankleY0;
  const armLen = [['Left'], ['Right']].map(([s]) => posOf(R[id[s + 'Arm']]).distanceTo(posOf(R[id[s + 'ForeArm']])) + posOf(R[id[s + 'ForeArm']]).distanceTo(posOf(R[id[s + 'Hand']]))).reduce((a, b) => a + b) / 2;
  const toePitch = (a, t) => { const v = t.clone().sub(a); return Math.atan2(-v.y, Math.hypot(v.x, v.z)); };
  const restPitch = [['Left'], ['Right']].map(([s]) => toePitch(posOf(R[id[s + 'Foot']]), posOf(R[id[s + 'ToeBase']])));
  const n = Math.round((spec.t1 - spec.t0) * spec.fps) + (spec.loop ? 0 : 1);
  // Root motion: the pelvis path over the window, as a straight line (cm/s); the mixer wraps at the end of the clip, so read just before it.
  const drift = new THREE.Vector3();
  if (spec.drift) {
    const tEnd = Math.min(spec.t1, c.duration - 1e-3);
    drift.copy(posOf(c.world(tEnd)[id.Hips])).sub(posOf(c.world(spec.t0)[id.Hips])).multiplyScalar(1 / ((tEnd - spec.t0) || 1));
    drift.y = 0;
  }
  const frames = [];
  let prevQ = null;
  const lastPole = [new THREE.Vector3(0, -0.5, -0.8), new THREE.Vector3(0, -0.5, -0.8)];
  for (let k = 0; k < n; k++) {
    const t = Math.min(c.duration, spec.t0 + k / spec.fps), W = c.world(t), f = [];
    const dH = delta(W, R, id.Hips), dS1 = delta(W, R, id.Spine1), dS2 = delta(W, R, id.Spine2), dHead = delta(W, R, id.Head);
    const qs = [dH, dH.clone().invert().multiply(dS1), dS1.clone().invert().multiply(dS2), dS2.clone().invert().multiply(dHead)];
    if (prevQ) qs.forEach((q, i) => { if (q.dot(prevQ[i]) < 0) { q.x *= -1; q.y *= -1; q.z *= -1; q.w *= -1; } });
    prevQ = qs.map((q) => q.clone());
    const hp = posOf(W[id.LeftUpLeg]).add(posOf(W[id.RightUpLeg])).multiplyScalar(0.5), travel = drift.clone().multiplyScalar(t - spec.t0);
    hp.sub(travel);
    f.push(hp.x / Lc, (hp.y - ankleY0) / Lc, hp.z / Lc);
    for (const q of qs) f.push(q.x, q.y, q.z, q.w);
    const chestInv = dS2.clone().invert();
    ['Left', 'Right'].forEach((s, si) => {
      const sh = posOf(W[id[s + 'Arm']]), el = posOf(W[id[s + 'ForeArm']]), wr = posOf(W[id[s + 'Hand']]);
      const v = wr.clone().sub(sh), axis = v.clone().normalize();
      f.push(...v.clone().divideScalar(armLen).applyQuaternion(chestInv).toArray());
      let o = perp(el.clone().sub(sh), axis);
      if (o.length() < armLen * 0.02) o = lastPole[si].clone(); else { o.normalize(); lastPole[si].copy(o); }
      f.push(...o.clone().applyQuaternion(chestInv).toArray());
    });
    ['Left', 'Right'].forEach((s, si) => {
      const hip = posOf(W[id[s + 'UpLeg']]), kn = posOf(W[id[s + 'Leg']]), an = posOf(W[id[s + 'Foot']]), toe = posOf(W[id[s + 'ToeBase']]);
      f.push((an.x - travel.x) / Lc, (an.y - ankleY0) / Lc, (an.z - travel.z) / Lc);
      const ax = an.clone().sub(hip).normalize();
      let o = perp(kn.clone().sub(hip), ax); o = o.length() < 1e-6 ? new THREE.Vector3(0, 0, 1) : o.normalize();
      f.push(o.x, o.y, o.z, toePitch(an, toe) - restPitch[si]);
    });
    if (spec.prop) {
      const hm = M4(W[id.RightHand]), col = (i) => new THREE.Vector3().setFromMatrixColumn(hm, i).normalize();
      let dir, up;
      dir = col(0); up = col(2);   // the blade: thumb axis of the hand, back edge = palm normal
      up = perp(up, dir).normalize();
      f.push(dir.x, dir.y, dir.z, up.x, up.y, up.z);
    } else f.push(0, 0, 0, 0, 0, 0);
    frames.push(f);
  }
  if (spec.settleFrom !== undefined) settleYaw(frames, spec);
  return { spec, frames, Lc, armLen };
}

/**
 * A clip that ends turned (a spin-slash leaves the body ~130 degrees round): from `settleFrom` (s into the window) the whole body is turned back about the vertical,
 * smoothly, so the last frame faces where the first one did and the game's return to the stance does not snap. World-space channels are rotated.
 */
function settleYaw(frames, spec) {
  const L = frames[frames.length - 1], endYaw = Math.atan2(2 * (L[6] * L[4] + L[3] * L[5]), 1 - 2 * (L[4] * L[4] + L[3] * L[3]));
  const v = new THREE.Vector3(), axis = new THREE.Vector3(0, 1, 0);
  frames.forEach((f, k) => {
    const t = k / spec.fps, u = Math.max(0, Math.min(1, (t - spec.settleFrom) / ((frames.length - 1) / spec.fps - spec.settleFrom)));
    if (u <= 0) return;
    const q = new THREE.Quaternion().setFromAxisAngle(axis, -endYaw * u * u * (3 - 2 * u));
    for (const i of [0, 31, 34, 38, 41, 45, 48]) { v.set(f[i], f[i + 1], f[i + 2]).applyQuaternion(q); f[i] = v.x; f[i + 1] = v.y; f[i + 2] = v.z; }
    const p = new THREE.Quaternion(f[3], f[4], f[5], f[6]).premultiply(q); f[3] = p.x; f[4] = p.y; f[5] = p.z; f[6] = p.w;
  });
}

const r = (v, d) => { const x = Math.round(v * 10 ** d) / 10 ** d; return Object.is(x, -0) ? 0 : x; };
function emit(b) {
  const { spec, frames } = b;
  const dur = (frames.length - (spec.loop ? 0 : 1)) / spec.fps;
  // quaternion channels need 5 decimals, everything else 4
  const quat = new Set([3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  const flat = frames.flatMap((f) => f.map((v, i) => r(v, quat.has(i) ? 5 : 4)));
  const impact = spec.impact !== undefined ? `, impact: ${r(spec.impact - spec.t0, 4)}` : '';
  const hy = frames.reduce((s, f) => s + f[1], 0) / frames.length, hx = frames.reduce((s, f) => s + f[0], 0) / frames.length, hz = frames.reduce((s, f) => s + f[2], 0) / frames.length;
  return `  ${spec.id}: { fps: ${spec.fps}, frames: ${frames.length}, loop: ${spec.loop}, duration: ${r(dur, 4)}${impact}, hasProp: ${!!spec.prop}, mean: [${r(hx, 4)}, ${r(hy, 4)}, ${r(hz, 4)}], // ${spec.file} ${spec.t0}..${spec.t1} s\n    data: [${flat.join(',')}] },`;
}

function build() {
  const baked = SPECS.map(bake);
  const head = `// GENERATED FILE: do not edit by hand. Re-generate with:  node scripts/bake-clips.mjs   (from the repo root; needs the Mixamo
// FBX animations in the repository root, which are git-excluded and never shipped. --check verifies this file is current.)
//
// Motion for the local player's idle, swimming, treading, sword slashes and guard reaction. Only the MOTION of the downloaded Mixamo
// animations is stored (joint trajectories normalised by leg length): no mesh, texture or skeleton. Baked ${BAKE_DATE} by scripts/bake-clips.mjs.
//   Source animations: 'Standing Idle', 'Standing Idle 03', 'Treading Water', 'Swimming', 'Stable Sword Outward Slash', 'Stable Sword Inward Slash',
//   'Sheathing Sword', 'Standing Block React Large' (Mixamo, Adobe; licence terms are not recorded in the files, see /CREDITS.md).
// Frame layout: see the header of scripts/bake-clips.mjs (STRIDE = ${STRIDE} numbers per frame).
export interface ClipData {
  fps: number; frames: number; loop: boolean;
  /** Length of the clip (s): for a loop, one cycle; otherwise first frame to last frame. */
  duration: number;
  /** One-shots: time (s) from the first frame at which the blow lands / the shot breaks. */
  impact?: number;
  hasProp: boolean;
  /** Mean hip-joint midpoint (leg lengths); water poses use it to re-anchor the clip to the surface. */
  mean: [number, number, number];
  data: number[];
}
export const CLIP_STRIDE = ${STRIDE};
export type ClipId = ${SPECS.map((s) => `'${s.id}'`).join(' | ')};

export const CLIPS: Record<ClipId, ClipData> = {
`;
  return head + baked.map(emit).join('\n') + '\n};\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
  // --only needs just that clip's own source (the other .glb inputs may not be present)
  for (const f of new Set(SPECS.filter((x) => x.file.endsWith('.glb') && (!only || x.id === only)).map((x) => x.file))) GLB.set(f, await GlbClip.load(path.join(ROOT, f)));
  if (only) {
    // Add or replace ONE clip in the existing clip-data.ts without needing every other source file (the FBX inputs are git-excluded).
    const spec = SPECS.find((x) => x.id === only);
    if (!spec) { console.error(`no spec '${only}'`); process.exit(1); }
    const entry = emit(bake(spec));
    let cur = fs.readFileSync(OUT, 'utf8');
    const start = cur.indexOf(`\n  ${only}: {`);
    if (start >= 0) { const d = cur.indexOf('data: [', start); let end = cur.indexOf('\n  ', d); if (end < 0) end = cur.lastIndexOf('\n};'); cur = cur.slice(0, start + 1) + entry + cur.slice(end); }
    else cur = cur.replace(/\n\};\n$/, `\n${entry}\n};\n`);
    if (!cur.includes(`'${only}'`)) cur = cur.replace(/(export type ClipId = [^;]*);/, `$1 | '${only}';`);
    fs.writeFileSync(OUT, cur);
    console.log(`baked ${only} into ${path.relative(ROOT, OUT)}`);
    process.exit(0);
  }
  const text = build();
  if (args.includes('--check')) {
    const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (cur !== text) { console.error('clip-data.ts is out of date: run node scripts/bake-clips.mjs'); process.exit(1); }
    console.log('clip-data.ts is up to date');
  } else if (args.includes('--stdout')) process.stdout.write(text);
  else { fs.writeFileSync(OUT, text); console.log(`wrote ${path.relative(ROOT, OUT)} (${(text.length / 1024).toFixed(0)} KB)`); }
}
