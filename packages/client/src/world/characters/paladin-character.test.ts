import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { Character, Pose } from './index';

/** What the Paladin adds to the Character interface (the rest is optional there or Paladin-only). */
type Paladin = Character & { setGroundSpeed(v: number): void; setTint(color: number | null, glow?: number): void };

// Models cannot load in Node: stand a recording fake in for the Paladin's figure, so the character's clip choices can be read off.
interface Call { name: string; once?: boolean; speed?: number; freezeAt?: number; fade?: number }
const calls: Call[] = [];
let finishedNow = false;
const INFO: Record<string, { duration: number; loop: boolean; speed: number; impact?: number }> = {
  Idle: { duration: 6.3, loop: true, speed: 0 }, Walk: { duration: 1.03, loop: true, speed: 2 }, Run: { duration: 0.53, loop: true, speed: 6.4 },
  slash: { duration: 0.7, loop: false, speed: 0, impact: 0.4 }, slash2: { duration: 0.65, loop: false, speed: 0, impact: 0.3 }, axeCombo2a: { duration: 1.05, loop: false, speed: 0, impact: 0.6 },
  bayonetStab: { duration: 0.8, loop: false, speed: 0, impact: 0.45 }, daggerStab: { duration: 1, loop: false, speed: 0, impact: 0.7 }, reactLarge: { duration: 1.77, loop: false, speed: 0, impact: 0.2 },
  hitReact: { duration: 1.4, loop: false, speed: 0, impact: 0.2 }, axeSpin: { duration: 1.5, loop: false, speed: 0, impact: 0.7 },
};
/** Any clip not listed above is a one-second cut with its blow at half a second. */
const info = (n: string) => INFO[n] ?? { duration: 1, loop: false, speed: 0, impact: 0.5 };
let mat: THREE.MeshStandardMaterial;
vi.mock('../model-library', () => ({ canLoadWorldModels: () => true, worldModelReady: () => true, loadWorldModel: () => Promise.resolve(true), loadWorldModels: () => Promise.resolve(), worldModelNow: () => null }));
vi.mock('../folk', () => ({
  createFolk: () => {
    const root = new THREE.Group();
    mat = new THREE.MeshStandardMaterial({ color: 0xffffff }); root.add(new THREE.Mesh(new THREE.BoxGeometry(), mat));
    return {
      modelId: 'paladin', root, height: 2.1, rigged: true, clips: Object.keys(INFO), setAct() { /* the Paladin never goes through the base acts */ throw new Error('setAct on a rich model'); },
      playClip(name: string, o: Omit<Call, 'name'> = {}) { calls.push({ name, ...o }); }, clipInfo: (n: string) => info(n), clipFinished: () => finishedNow, setSpeed() { /* */ }, update() { /* */ }, dispose() { root.removeFromParent(); },
    };
  },
  VILLAGER_MODELS: [],
}));
const { createPaladinCharacter } = await import('./model-character');

const make = () => createPaladinCharacter({ look: 7, role: 'smuggler', owner: 'npc', quality: 'low', mocapCombat: true }) as Paladin;
const run = (c: Paladin, sec: number, dt = 0.05) => { for (let t = 0; t < sec; t += dt) { finishedNow = false; c.update(dt, t); } };
const last = () => calls[calls.length - 1];
beforeEach(() => { calls.length = 0; finishedNow = false; });

describe('the Paladin as a ship character', () => {
  it('replaces the code-built figure for every pose, the fighting ones included', () => {
    const c = make(); const root = c.root as THREE.Group;
    run(c, 0.2);
    const [inner, model] = [root.children[0], root.children[1]];
    expect(model.visible).toBe(true);
    for (const p of ['idle', 'walk', 'slash', 'stab', 'guard', 'parry', 'helm', 'repair', 'lunge'] as Pose[]) { c.setPose(p); run(c, 0.2); expect(model.visible, p).toBe(true); expect(inner.visible, p).toBe(false); }
    c.dispose();
  });

  it('walks and runs with the clip at the pace of the ground', () => {
    const c = make(); run(c, 0.1);
    c.setPose('walk'); run(c, 0.1); expect(last()).toMatchObject({ name: 'Walk' });
    c.setGroundSpeed(1.4); run(c, 0.1); expect(last().speed).toBeCloseTo(0.7, 2);
    c.setPose('run'); c.setGroundSpeed(6.4); run(c, 0.1); expect(last()).toMatchObject({ name: 'Run' }); expect(last().speed).toBeCloseTo(1, 2);
    c.setPose('idle'); run(c, 0.1); expect(last()).toMatchObject({ name: 'Idle' });
    c.dispose();
  });

  it('plays a swing once, landing its blow on the time the caller asked for, then returns to the pose', () => {
    const c = make(); c.setPose('guard'); run(c, 0.1); calls.length = 0;
    // The caller (an enemy's telegraph) stretches a slash to wind-up / 0.4: a 0.8 s wind-up is a 2 s shot, its blow at 0.8 s.
    c.play('slash', 2, false); run(c, 0.05);
    const shot = calls.find(k => k.once)!;
    expect(shot.speed! * 0.8).toBeCloseTo(info(shot.name).impact!, 1);
    expect(c.playing()).toBe('slash');
    run(c, 2.2); expect(c.playing()).toBeNull(); expect(last()).toMatchObject({ name: 'Idle' });
    c.dispose();
  });

  it('takes a different cut each time it swings', () => {
    const c = make(); const cuts: string[] = [];
    for (let i = 0; i < 6; i++) { calls.length = 0; c.play('slash', 0.5, false); run(c, 0.1); cuts.push(calls.find(k => k.once)!.name); c.stopPlay(); run(c, 0.1); }
    expect(new Set(cuts).size).toBeGreaterThan(1);
  });

  it('thrusts, reels and falls', () => {
    const c = make();
    c.play('stab', 0.5, false); run(c, 0.1); expect(['bayonetStab', 'daggerStab']).toContain(calls.find(k => k.once)!.name); c.stopPlay();
    calls.length = 0; c.play('hitReact', 0.6, false); run(c, 0.1); expect(calls.find(k => k.once)).toMatchObject({ name: 'hitReact' });
    c.stopPlay(); calls.length = 0; c.play('fall', 1.1, true); run(c, 0.1);
    const f = calls.find(k => k.once)!; expect(f.name).toBe('reactLarge'); expect(f.freezeAt).toBeGreaterThan(0.5);
    run(c, 3); expect(c.playing()).toBe('fall');          // held until stopPlay
    c.stopPlay(); run(c, 0.1); expect(c.playing()).toBeNull();
    c.dispose();
  });

  it('keeps swinging while it stands in an attack pose, one cut after another with a breath between', () => {
    const c = make(); c.setPose('slash'); const seen: string[] = [];
    for (let t = 0; t < 12; t += 0.05) { finishedNow = true; c.update(0.05, t); const k = calls.at(-1); if (k && k.once && k.name !== seen.at(-1)) seen.push(k.name); }
    expect(seen.length).toBeGreaterThanOrEqual(4); expect(new Set(seen).size).toBeGreaterThanOrEqual(3);
    expect(calls.some(k => k.name === 'Idle')).toBe(true);
    c.dispose();
  });

  it('tints the model (the enemy captain’s red coat) without touching the shared material, and clears it again', () => {
    const c = make(); run(c, 0.1); const m = mat.color.clone();
    c.setTint(0xc2504a, 0.14); run(c, 0.1);
    const mesh = ((c.root as THREE.Group).children[1] as THREE.Group).children[0] as THREE.Mesh;
    expect(mesh.material).not.toBe(mat); expect((mesh.material as THREE.MeshStandardMaterial).color.r).toBeGreaterThan((mesh.material as THREE.MeshStandardMaterial).color.g);
    expect(mat.color.equals(m)).toBe(true);
    c.setTint(null); expect(mesh.material).toBe(mat);
    c.dispose();
  });
});
