// The island animals as sculpted, jointed models: for every species the list of parts (body, head, tail, ears, eyes, legs with
// knees, wings with a hand, claws), where each joint sits, and a builder that sculpts that part's geometry (lofted bodies with
// painted markings, see animal-models.ts). Parts are children of one rig; "attached" parts (lower legs, hand wings, eyes, tail
// segments) follow their parent through a tiny forward-kinematics pass in animals.ts, so a knee really bends. Body-local space:
// +Z forward, +X right, +Y up, feet on y = 0 (flyers are centred on the body).
import { ANIMALS, type AnimalId } from '@ahoy/shared';
import type * as THREE from 'three';
import type { Gait } from './animal-motion';
import type { SkinKind } from './animal-skins';
import {
  body, coat, eye, feather, flat, hoof, make, mixRGB, paw, rgb, shade, smoothstep, st, toes,
  wingArm, wingHand, type BuildCtx, type LoftSample, type RGB, type Shader, type V3, type WingStyle,
} from './animal-models';

export type Anim = 'none' | 'leg' | 'head' | 'tail' | 'wing' | 'claw' | 'body' | 'shin' | 'tip' | 'ear' | 'eyes';

export interface PartSpec {
  anim: Anim;
  /** Joint position in body space. */
  pos: V3;
  build: (c: BuildCtx) => THREE.BufferGeometry;
  skin: SkinKind;
  /** Gait phase offset (legs, radians) / flap phase. */
  phase?: number;
  /** -1 left, +1 right (legs, wings, claws, ears). */
  side?: number;
  /** Follows another part (index into the parts list): `offset` is the joint's position in the parent's frame. */
  attach?: { to: number; offset: V3 };
  /** Leg: its total length to the ground (m). Used for the stride and the hip drop. */
  len?: number;
  /** Free tag for the animator: 'fore' | 'hind' | 'arm' | 'wingtip' ... */
  tag?: string;
}

export type Family = 'quad' | 'biped';
export interface Spec {
  parts: PartSpec[];
  /** Body scale (1 = the sizes below, in metres). */
  scale: number;
  /** Extra yaw so the model travels the way the heading says (crabs go sideways). */
  yawOffset: number;
  /** Walk swing amplitude (rad). */
  amp: number;
  family: Family;
  gait: Gait;
  /** Quadrupeds: walk (lateral sequence) or trot (diagonal pairs). */
  quad?: 'walk' | 'trot';
  /** Leg length (m), half body length and half width for the ground tilt and the stride. */
  legLen: number; halfLen: number; halfWid: number;
  /** Full wingspan when spread (m), for flyers. */
  wingSpan?: number;
}

const C = (id: AnimalId): RGB => rgb(ANIMALS[id].color);
const R = rgb;

// ───────── Shared limb builders ─────────

interface UpperOpts { len: number; rx0: number; ry0: number; rx1: number; ry1: number; bz?: number; col: Shader; rings?: number }
function legUpper(c: BuildCtx, o: UpperOpts): THREE.BufferGeometry {
  const bz = o.bz ?? 0;
  return make(mb => body(mb, [st(0, 0.012, 0, o.rx0, o.ry0), st(0, -o.len * 0.5, bz * 0.45, o.rx0 * 0.72 + o.rx1 * 0.28, o.ry0 * 0.72 + o.ry1 * 0.28), st(0, -o.len, bz, o.rx1, o.ry1)], c, o.col, { rings: o.rings ?? 6, sides: 7, up: [0, 0, 1] }));
}
interface LowerOpts { len: number; r: number; col: Shader; end: 'hoof' | 'paw' | 'split' | 'none'; endCol: RGB; toeCol?: RGB; w?: number; bz?: number }
function legLower(c: BuildCtx, o: LowerOpts): THREE.BufferGeometry {
  const bz = o.bz ?? 0, L = o.len;
  return make(mb => {
    body(mb, [st(0, 0.004, 0, o.r * 1.08, o.r * 1.1), st(0, -L * 0.4, bz * 0.5, o.r * 0.68, o.r * 0.72), st(0, -L * 0.86, bz, o.r * 0.82, o.r * 0.86)], c, o.col, { rings: 6, sides: 7, up: [0, 0, 1] });
    const w = o.w ?? o.r * 2.2;
    if (o.end === 'hoof' || o.end === 'split') hoof(mb, 0, -L, bz, w, L * 0.14, o.endCol, o.end === 'split' ? 1 : 0);
    else if (o.end === 'paw') paw(mb, 0, -L, bz, w, L * 0.22, o.col({ s: 1, ang: 0, p: [0, -L, 0], out: [0, 0, 1] }), o.toeCol ?? R('#d9d2c4'));
  });
}

type Add = (p: PartSpec) => number;
/** Adds the four legs (upper + lower) of a quadruped; phases come from the gait. */
function quadLegs(add: Add, ph: { fl: number; fr: number; hl: number; hr: number }, o: {
  fore: { pos: V3; stance: number; len: number; up: (c: BuildCtx, s: number) => THREE.BufferGeometry; low: (c: BuildCtx, s: number) => THREE.BufferGeometry; knee: V3 };
  hind: { pos: V3; stance: number; len: number; up: (c: BuildCtx, s: number) => THREE.BufferGeometry; low: (c: BuildCtx, s: number) => THREE.BufferGeometry; knee: V3 };
  skin: SkinKind;
}): void {
  const TAU = Math.PI * 2;
  for (const [tag, g, p] of [['fore', o.fore, ph], ['hind', o.hind, ph]] as const) {
    for (const s of [-1, 1]) {
      const phase = (tag === 'fore' ? (s < 0 ? p.fl : p.fr) : (s < 0 ? p.hl : p.hr)) * TAU;
      const i = add({ anim: 'leg', pos: [s * g.stance, g.pos[1], g.pos[2]], phase, side: s, len: g.len, tag, skin: o.skin, build: c => g.up(c, s) });
      add({ anim: 'shin', pos: [s * g.stance, g.pos[1], g.pos[2]], phase, side: s, len: g.len, tag, skin: o.skin, attach: { to: i, offset: g.knee }, build: c => g.low(c, s) });
    }
  }
}

/** A floppy or pointed ear on the side of the head, `base` joint on the head, hanging/pointing along `dir`. */
function ear(c: BuildCtx, side: number, len: number, wid: number, dir: V3, col: Shader, inner?: RGB): THREE.BufferGeometry {
  return make(mb => {
    const k = Math.hypot(...dir) || 1, d: V3 = [dir[0] / k, dir[1] / k, dir[2] / k];
    body(mb, [st(0, 0, 0, wid * 0.55, 0.004), st(d[0] * len * 0.5 * side, d[1] * len * 0.5, d[2] * len * 0.5, wid * 0.5, 0.0035), st(d[0] * len * side, d[1] * len, d[2] * len, wid * 0.08, 0.003)],
      c, col, { rings: 5, sides: 5, up: [side, 0.3, 0] });
    if (inner) body(mb, [st(side * 0.0015, 0.001, 0.002, wid * 0.32, 0.004), st(d[0] * len * 0.55 * side + side * 0.0015, d[1] * len * 0.55, d[2] * len * 0.55 + 0.002, wid * 0.28, 0.0035)], c, flat(inner), { rings: 3, sides: 4, up: [side, 0.3, 0] });
  });
}

/** Both eyes of a head as one glossy part. */
function eyesPart(x: number, y: number, z: number, r: number, iris?: RGB): (c: BuildCtx) => THREE.BufferGeometry {
  return () => make(mb => { for (const s of [-1, 1]) eye(mb, s * x, y, z, r, s, iris); });
}

const WHITE = R('#f4efe4'), CREAM = R('#e9ddc6');

// ───────── Species ─────────

// ───────── Birds ─────────

function birdLegs(add: Add, o: { x: number; y: number; z: number; up: number; low: number; r: number; col: RGB; thigh: Shader; toeLen: number; ntoes: number; hind: number; skin?: SkinKind }): void {
  for (const s of [-1, 1]) {
    const ph = (s < 0 ? 0 : 0.5) * Math.PI * 2;
    const i = add({ anim: 'leg', pos: [s * o.x, o.y, o.z], skin: o.skin ?? 'feather', phase: ph, side: s, len: o.up + o.low, tag: 'bird', build: c => legUpper(c, { len: o.up, rx0: o.r * 2.4, ry0: o.r * 2.6, rx1: o.r * 1.1, ry1: o.r * 1.2, bz: 0, col: o.thigh }) });
    add({ anim: 'shin', pos: [s * o.x, o.y, o.z], skin: 'scale', phase: ph, side: s, len: o.up + o.low, tag: 'bird', attach: { to: i, offset: [0, -o.up, 0] },
      build: c => make(mb => {
        body(mb, [st(0, 0.003, 0, o.r * 1.1, o.r * 1.1), st(0, -o.low * 0.5, 0, o.r * 0.8, o.r * 0.8), st(0, -o.low * 0.96, 0, o.r, o.r)], c, flat(o.col), { rings: 5, sides: 5, up: [0, 0, 1] });
        toes(mb, -o.low, o.toeLen, o.r * 0.75, o.col, R('#2a2420'), o.ntoes, 0.5, o.hind);
      }) });
  }
}

function birdWings(add: Add, w: WingStyle, x: number, y: number, z: number, tag = 'wing'): void {
  for (const s of [-1, 1]) {
    const i = add({ anim: 'wing', pos: [s * x, y, z], skin: 'feather', side: s, tag, phase: s, build: c => wingArm(c, w, s) });
    add({ anim: 'tip', pos: [s * x, y, z], skin: 'feather', side: s, tag, attach: { to: i, offset: [s * w.arm, 0, 0] }, build: c => wingHand(c, w, s) });
  }
}

function chicken(): Spec {
  const base = C('chicken'), gold = R('#d8913a'), black = R('#1d2420'), green = R('#2c5a4a'), red = R('#c42a2a');
  const plume = coat(base, { belly: shade(base, 0.7), bellyAmt: 0.5, mottle: gold, mottleAmt: 0.6, mottleScale: 22, seed: 41, mark: (a, c) => (a.s < 0.28 ? mixRGB(c, black, 0.7 * (1 - a.s / 0.28)) : c) });
  const parts: PartSpec[] = [];
  const add: Add = p => parts.push(p) - 1;
  add({ anim: 'body', pos: [0, 0.26, 0], skin: 'feather', build: c => make(mb => body(mb, [st(0, -0.01, 0.17, 0.02, 0.025), st(0, -0.015, 0.12, 0.075, 0.085), st(0, 0, 0, 0.085, 0.095), st(0, 0.02, -0.1, 0.07, 0.085), st(0, 0.05, -0.18, 0.035, 0.05), st(0, 0.07, -0.22, 0.012, 0.02)], c, plume, { rings: 10 })) });
  const head = add({ anim: 'head', pos: [0, 0.33, 0.11], skin: 'feather', build: c => make(mb => {
    const hackle: Shader = a => mixRGB(gold, shade(base, 0.9), a.s * 0.4 + 0.1 * Math.sin(a.p[1] * 160));
    body(mb, [st(0, -0.015, -0.012, 0.046, 0.046), st(0, 0.05, 0.002, 0.03, 0.03), st(0, 0.105, 0.022, 0.02, 0.022)], c, hackle, { rings: 7, capStart: false });
    mb.ellipsoid(0, 0.145, 0.04, 0.019, 0.022, 0.03, R('#dcc9a8'), undefined, undefined, 7);
    body(mb, [st(0, 0.145, 0.062, 0.011, 0.01), st(0, 0.14, 0.085, 0.006, 0.006), st(0, 0.136, 0.1, 0.002, 0.002)], c, a => mixRGB(R('#e8b24a'), R('#a8742a'), a.s), { rings: 4, sides: 5 });
    for (let i = 0; i < 3; i++) mb.ellipsoid(0, 0.172 + (i === 1 ? 0.012 : 0.0), 0.022 + i * 0.016, 0.004, i === 1 ? 0.02 : 0.015, 0.014, red, undefined, undefined, 5);
    mb.ellipsoid(0, 0.11, 0.068, 0.005, 0.02, 0.008, red, undefined, undefined, 5);
    for (const s of [-1, 1]) mb.ellipsoid(s * 0.016, 0.122, 0.044, 0.004, 0.011, 0.008, R('#d4c4b0'), undefined, undefined, 4);
  }) });
  add({ anim: 'eyes', pos: [0, 0.33, 0.11], skin: 'eye', attach: { to: head, offset: [0, 0, 0] }, build: eyesPart(0.0195, 0.153, 0.05, 0.0065, R('#c46a1a')) });
  add({ anim: 'tail', pos: [0, 0.32, -0.17], skin: 'feather', build: c => make(mb => {
    const nf = c.lod ? 3 : 6;
    for (let i = 0; i < nf; i++) {
      const u = i / (nf - 1) - 0.5, dx = u * 0.1;
      const col = (a: LoftSample): RGB => mixRGB(mixRGB(green, black, 0.35), gold, smoothstep(0.85, 1, a.s) * 0.5);
      body(mb, [st(0, 0, 0, 0.018, 0.004), st(dx * 0.6, 0.06, -0.035, 0.022, 0.004), st(dx * 1.1, 0.1, -0.1, 0.022, 0.004), st(dx * 1.4, 0.09, -0.17, 0.012, 0.003)], c, col, { rings: 6, sides: 4, up: [Math.cos(u * 1.4), 0, Math.sin(u * 1.4)] });
    }
  }) });
  birdWings(add, { arm: 0.09, hand: 0.1, chord: 0.12, cover: shade(gold, 0.95), second: base, primary: shade(base, 0.7), tip: black, shaftCol: R('#e9d8b8'), nPrim: 7, nSec: 7, thick: 0.012 }, 0.082, 0.32, 0.05);
  birdLegs(add, { x: 0.04, y: 0.2, z: -0.01, up: 0.09, low: 0.11, r: 0.0085, col: R('#d6aa48'), thigh: plume, toeLen: 0.05, ntoes: 3, hind: 0.4 });
  return { parts, scale: 1, yawOffset: 0, amp: 0.7, family: 'biped', gait: 'bird', legLen: 0.2, halfLen: 0.15, halfWid: 0.06 };
}

// ───────── Stand-ins for the big game and the creatures ─────────
// These species are drawn from their rigged / sculpted world models (WORLD_ANIMALS in animals.ts) in the browser; the plain
// shapes below are what shows until the model has loaded, and what tests and a failed download see.

/** A plain four-legged stand-in (body, head, tail, four legs) `h` tall at the shoulder. */
function standInQuad(id: AnimalId, o: { h: number; len: number; wid: number; neck: number; head: number; horn?: string }): () => Spec {
  return () => {
    const base = C(id), fur = coat(base, { belly: shade(base, 1.2), bellyAmt: 0.5, seed: 7 }), hooves = R('#2b221b');
    const legLen = o.h * 0.55, hl = o.len / 2, hw = o.wid / 2, bodyY = legLen + (o.h - legLen) / 2, br = (o.h - legLen) / 2;
    const parts: PartSpec[] = [];
    const add: Add = p => parts.push(p) - 1;
    add({ anim: 'body', pos: [0, bodyY, 0], skin: 'fur', build: c => make(mb => body(mb, [st(0, 0, hl, hw * 0.6, br * 0.7), st(0, 0, hl * 0.4, hw, br), st(0, 0, -hl * 0.4, hw, br), st(0, 0, -hl, hw * 0.6, br * 0.7)], c, fur, { rings: 8 })) });
    const hr = o.head / 2;
    const head = add({ anim: 'head', pos: [0, o.h + o.neck * 0.5, hl], skin: 'fur', build: c => make(mb => {
      body(mb, [st(0, -o.neck - br * 0.3, -hr * 0.6, hw * 0.45, hw * 0.5), st(0, 0, hr * 0.2, hr * 0.8, hr * 0.85), st(0, -hr * 0.2, hr * 1.4, hr * 0.5, hr * 0.5)], c, fur, { rings: 6 });
      if (o.horn) for (const s of [-1, 1]) body(mb, [st(s * hr * 0.5, hr * 0.6, 0, hr * 0.12, hr * 0.12), st(s * hr * 1.2, hr * 1.4, -hr * 0.3, hr * 0.04, hr * 0.04)], c, flat(R(o.horn)), { rings: 4, sides: 5 });
    }) });
    add({ anim: 'eyes', pos: [0, o.h + o.neck * 0.5, hl], skin: 'eye', attach: { to: head, offset: [0, 0, 0] }, build: eyesPart(hr * 0.55, hr * 0.25, hr * 0.7, hr * 0.12) });
    add({ anim: 'tail', pos: [0, bodyY + br * 0.5, -hl], skin: 'fur', build: c => make(mb => body(mb, [st(0, 0, 0, br * 0.15, br * 0.15), st(0, -br * 0.9, -br * 0.3, br * 0.08, br * 0.08)], c, fur, { rings: 4, sides: 5 })) });
    const r = Math.max(0.02, o.wid * 0.1), half = legLen / 2;
    const leg = (z: number) => ({ pos: [0, legLen + r * 0.6, z] as V3, // the hoof sits below the shin's end: lift the joint so the feet stand on y = 0
       stance: hw * 0.65, len: legLen, knee: [0, -half, 0] as V3,
      up: (c: BuildCtx) => legUpper(c, { len: half, rx0: r * 1.5, ry0: r * 1.7, rx1: r, ry1: r, col: fur }),
      low: (c: BuildCtx) => legLower(c, { len: half, r: r * 0.85, col: fur, end: 'hoof', endCol: hooves, w: r * 2.2 }) });
    quadLegs(add, { fl: 0, hr: 0, fr: 0.5, hl: 0.5 }, { skin: 'fur', fore: leg(hl * 0.7), hind: leg(-hl * 0.7) });
    return { parts, scale: 1, yawOffset: 0, amp: 0.45, family: 'quad', gait: 'trot', quad: 'trot', legLen, halfLen: hl, halfWid: hw };
  };
}

/** A plain upright stand-in (legs, body, head) for the creatures, `h` tall. */
function standInBiped(id: AnimalId, h: number, wide = 0.26): () => Spec {
  return () => {
    const base = C(id), skin = coat(base, { seed: 11 }), w = h * wide, legH = h * 0.45, bodyH = h * 0.36, hr = h * 0.095;
    const parts: PartSpec[] = [];
    const add: Add = p => parts.push(p) - 1;
    add({ anim: 'body', pos: [0, legH + bodyH / 2, 0], skin: 'hide', build: c => make(mb => body(mb, [st(0, -bodyH / 2, 0, w * 0.4, w * 0.28), st(0, 0, 0, w * 0.5, w * 0.32), st(0, bodyH / 2, 0, w * 0.55, w * 0.3)], c, skin, { rings: 6, up: [0, 0, 1] })) });
    const head = add({ anim: 'head', pos: [0, legH + bodyH, 0], skin: 'hide', build: c => make(mb => body(mb, [st(0, 0, 0, hr * 0.6, hr * 0.6), st(0, hr, 0, hr, hr), st(0, hr * 2, 0, hr * 0.6, hr * 0.6)], c, skin, { rings: 5, up: [0, 0, 1] })) });
    add({ anim: 'eyes', pos: [0, legH + bodyH, 0], skin: 'eye', attach: { to: head, offset: [0, 0, 0] }, build: eyesPart(hr * 0.4, hr * 1.1, hr * 0.85, hr * 0.15) });
    const r = w * 0.15, half = legH / 2, TAU = Math.PI * 2;
    for (const s of [-1, 1]) {
      const phase = (s < 0 ? 0 : 0.5) * TAU;
      const i = add({ anim: 'leg', pos: [s * w * 0.25, legH, 0], phase, side: s, len: legH, skin: 'hide', build: c => legUpper(c, { len: half, rx0: r * 1.3, ry0: r * 1.3, rx1: r, ry1: r, col: skin }) });
      add({ anim: 'shin', pos: [s * w * 0.25, legH, 0], phase, side: s, len: legH, skin: 'hide', attach: { to: i, offset: [0, -half, 0] }, build: c => legLower(c, { len: half, r: r * 0.9, col: skin, end: 'paw', endCol: shade(base, 0.6), w: r * 2.4 }) });
    }
    return { parts, scale: 1, yawOffset: 0, amp: 0.5, family: 'biped', gait: 'walk', legLen: legH, halfLen: w * 0.3, halfWid: w * 0.5 };
  };
}

const BUILDERS: Record<AnimalId, () => Spec> = {
  chicken,
  goblin: standInBiped('goblin', 1.4, 0.4), orc_brute: standInBiped('orc_brute', 2.7, 0.36), orc_warchief: standInBiped('orc_warchief', 2.8, 0.36),
  minotaur: standInBiped('minotaur', 2.9, 0.4), huntress: standInBiped('huntress', 2.4),
  oathbreaker: standInBiped('oathbreaker', 2.7, 0.32), guardian: standInBiped('guardian', 3.6, 0.3),
  wolf: standInQuad('wolf', { h: 0.75, len: 1.15, wid: 0.32, neck: 0.1, head: 0.3 }),
};

const specCache = new Map<AnimalId, Spec>();
/** The spec (parts, joints, builders) of one species; built lazily and cached. */
export function speciesSpec(id: AnimalId): Spec {
  let s = specCache.get(id);
  if (!s) { s = BUILDERS[id](); specCache.set(id, s); }
  return s;
}
export const SPECIES_IDS = Object.keys(BUILDERS) as AnimalId[];
