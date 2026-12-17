// @ts-ignore
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CANINE_CLIPS, ClipCanineRig, WOLF_CLIP_SPEC, canineGaitFor, canineTimeScale, gaitSpeeds } from './canine-rig';
import { WOLF_SPECS, WOLF_TIMBER_CLIP_SPEC, WOLF_TIMBER_SCALE } from './wolves';
import { WolfFigure } from './wolf-figure';
import { WOLF_SIZE } from './wolf-plan';

const FILE = new URL('../../public/models/animals/wolf-timber.glb', import.meta.url);
const json = (): { animations: { name: string }[]; accessors: { count: number; min?: number[]; max?: number[] }[]; skins: unknown[]; materials: { alphaMode?: string }[] } => { const b = readFileSync(FILE); return JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))); };

/** A bone-less stand-in model carrying the clips of the real file (one empty track each), enough for the rig's clip bookkeeping. */
function stand(names: readonly string[], dur: Record<string, number> = {}): { scene: THREE.Object3D; clips: THREE.AnimationClip[] } {
  const scene = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()); m.name = 'body'; scene.add(m);
  return { scene, clips: names.map(n => new THREE.AnimationClip(n, dur[n] ?? 1, [new THREE.NumberKeyframeTrack('body.position[y]', [0, dur[n] ?? 1], [0, 0.1])])) };
}
const ALL = [...CANINE_CLIPS, 'combat', 'bite', 'jump', 'recoil'];

describe('wolf-timber.glb', () => {
  it('carries the rig clips and the Timber Wolf’s own: idle, walk, trot, gallop, roar, combat, bite, jump, recoil', () => {
    const j = json(), names = j.animations.map(a => a.name);
    for (const k of ALL) expect(names, k).toContain(k);
    expect(j.skins).toHaveLength(1);
  });
  it('is a light file with a cut-out fur (no sorted transparency)', () => {
    expect(readFileSync(FILE).byteLength).toBeLessThan(2_000_000);
    for (const m of json().materials) expect(m.alphaMode).toBe('MASK');
  });
});

describe('the Timber Wolf’s size and gaits', () => {
  it('is drawn at half size so the boss multiplier keeps the boss as big as before', () => {
    expect(WOLF_SPECS.timber).toBe(WOLF_TIMBER_CLIP_SPEC);
    expect(WOLF_TIMBER_SCALE * 2.9 * WOLF_SIZE.boss).toBeGreaterThan(4.5);          // the model is ~2.9 m long: a boss of ~5 m, as with the scan wolf (1.39 m x 3.5)
    expect(WOLF_TIMBER_SCALE * 2.9 * WOLF_SIZE.boss).toBeLessThan(5.8);
    expect(1.39 * WOLF_SIZE.boss).toBeCloseTo(4.87, 1);
  });
  it('walks, trots and runs on its own clips: the planted-paw speeds are the clip speeds, and the run is the trot clip timed faster', () => {
    const G = gaitSpeeds(WOLF_TIMBER_CLIP_SPEC), n = WOLF_TIMBER_CLIP_SPEC.natural;
    expect(canineGaitFor(0, WOLF_TIMBER_CLIP_SPEC)).toBe('idle');
    expect(canineGaitFor(n.walk, WOLF_TIMBER_CLIP_SPEC)).toBe('walk');
    expect(canineGaitFor(n.trot, WOLF_TIMBER_CLIP_SPEC)).toBe('trot');
    expect(canineGaitFor(G.trotToGallop + 0.1, WOLF_TIMBER_CLIP_SPEC, 'trot')).toBe('gallop');
    // no step change in the playback speed where the trot hands over to the run (trot clip at 1.68x vs the run's natural speed)
    const before = canineTimeScale('trot', G.trotToGallop - 0.01, WOLF_TIMBER_CLIP_SPEC), after = canineTimeScale('gallop', G.trotToGallop + 0.01, WOLF_TIMBER_CLIP_SPEC);
    expect(Math.abs(before - after)).toBeLessThan(0.6);
    expect(WOLF_CLIP_SPEC.natural.gallop).toBeGreaterThan(0);
  });
});

describe('ClipCanineRig one-shots (bite, jump, recoil, guard stance)', () => {
  const mk = (names = ALL) => { const a = stand(names, { bite: 1.33, jump: 1.4, recoil: 1.17 }); return new ClipCanineRig(a.scene, a.clips, WOLF_TIMBER_CLIP_SPEC, false, 1, 1); };
  const still = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, howl: false };
  it('knows which clips the model has; a model without them (the scan wolf) refuses them without side effects', () => {
    const r = mk(); expect(r.has('bite') && r.has('jump') && r.has('recoil') && r.has('combat')).toBe(true);
    const plain = mk(CANINE_CLIPS as unknown as string[]);
    expect(plain.has('bite')).toBe(false); expect(plain.perform('bite')).toBe(false); expect(plain.playing).toBeNull(); expect(plain.clip).toBe('idle');
  });
  it('a bite plays over the gait, then hands the body back to it', () => {
    const r = mk(); r.apply({ ...still, speed: 0 }, 0.016);
    expect(r.perform('bite', 1)).toBe(true); expect(r.playing).toBe('bite'); expect(r.clip).toBe('bite');
    for (let i = 0; i < 40; i++) r.apply({ ...still, speed: 3 }, 1 / 60);          // 0.67 s: still biting although the speed says run
    expect(r.clip).toBe('bite');
    for (let i = 0; i < 80; i++) r.apply({ ...still, speed: 3 }, 1 / 60);          // past the 1.33 s clip
    expect(r.playing).toBeNull(); expect(r.clip).not.toBe('bite');
  });
  it('time scale speeds a one-shot up', () => {
    const r = mk(); r.perform('recoil', 2);
    for (let i = 0; i < 40; i++) r.apply(still, 1 / 60);                              // 0.67 s x2 = 1.33 s > 1.17 s
    expect(r.playing).toBeNull();
  });
  it('a waiting wolf holds the guard stance and leaves it for a gait', () => {
    const r = mk(); r.apply({ ...still, act: 'guard' }, 0.016); expect(r.clip).toBe('combat');
    r.apply({ ...still, speed: 1.5, act: 'guard' }, 0.016); expect(r.clip).not.toBe('combat');   // moving: the guard is dropped
    r.apply({ ...still, speed: 0 }, 0.016); expect(r.clip).toBe('idle');
  });
});

describe('the boss wolf figure drives the Timber Wolf’s clips', () => {
  const build = () => { const f = new WolfFigure('boss', 3); const a = stand(ALL, { bite: 1.33, jump: 1.4, recoil: 1.17 }); f.build({ scene: a.scene, clips: a.clips }); return f; };
  it('is the timber model, at the boss size', () => { const f = build(); expect(f.rig!.spec).toBe(WOLF_TIMBER_CLIP_SPEC); expect(f.size).toBe(WOLF_SIZE.boss); });
  it('starts its bite clip in the wind-up so that the snap lands with the strike, and its pounce clip for a lunge', () => {
    const f = build(); f.telegraph('bite', 1.2);
    f.update(0.1, 0); expect(f.rig!.playing).toBeNull();                              // 0.1 s in: still crouching, the clip starts ~0.25 s before the strike
    for (let i = 0; i < 30; i++) f.update(1 / 30, 0);                                // 1.1 s in
    expect(f.rig!.playing).toBe('bite');
    const g = build(); g.telegraph('lunge', 1.0);
    for (let i = 0; i < 25; i++) g.update(1 / 30, 0);                                // 0.83 s in: the leap starts 0.28 s before the strike
    expect(g.rig!.playing).toBe('jump');
  });
  it('a flinch plays the recoil clip and a wolf waiting for its next swing holds its guard', () => {
    const f = build(); f.play('stagger'); expect(f.rig!.playing).toBe('recoil');
    const g = build(); g.drive({ state: 'attack', vel: 0, groundY: 0 }); g.update(0.1, 0); expect(g.rig!.clip).toBe('combat');
  });
  it('the scan wolf (no extra clips) still moves with the procedural poses alone', () => {
    const f = new WolfFigure('boss', 3); const a = stand(CANINE_CLIPS as unknown as string[]); f.build({ scene: a.scene, clips: a.clips }, 'alpha');
    f.telegraph('bite', 0.7); for (let i = 0; i < 40; i++) f.update(1 / 30, 0);
    expect(f.rig!.playing).toBeNull();
  });
});

describe('the alpha (big guard) wolves are Timber Wolves too', () => {
  const build = (v: 'alpha' | 'lesser') => { const f = new WolfFigure(v, 3); const a = stand(ALL, { bite: 1.33, jump: 1.4, recoil: 1.17 }); f.build({ scene: a.scene, clips: a.clips }); return f; };
  it('an alpha uses the timber model at the alpha size (about 3 m long, as the scan wolf was); the lesser wolf keeps its own', () => {
    const f = build('alpha'); expect(f.rig!.spec).toBe(WOLF_TIMBER_CLIP_SPEC);
    expect(f.size).toBeGreaterThan(WOLF_SIZE.alpha * 0.9); expect(f.size).toBeLessThan(WOLF_SIZE.alpha * 1.1);
    expect(WOLF_TIMBER_SCALE * 2.9 * WOLF_SIZE.alpha).toBeGreaterThan(2.6); expect(WOLF_TIMBER_SCALE * 2.9 * WOLF_SIZE.alpha).toBeLessThan(3.5);
    expect(build('lesser').rig!.spec).toBe(WOLF_SPECS.lesser);
  });
  it('an alpha plays the Timber Wolf’s bite, pounce, recoil and guard stance', () => {
    const f = build('alpha'); f.telegraph('bite', 1.2); for (let i = 0; i < 36; i++) f.update(1 / 30, 0); expect(f.rig!.playing).toBe('bite');
    const g = build('alpha'); g.play('stagger'); expect(g.rig!.playing).toBe('recoil');
    const h = build('alpha'); h.drive({ state: 'attack', vel: 0, groundY: 0 }); h.update(0.1, 0); expect(h.rig!.clip).toBe('combat');
  });
});
