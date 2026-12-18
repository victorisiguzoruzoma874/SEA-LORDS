import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

// Models cannot load in Node: a recording fake stands in for the Void Pirate's figure (with its two sword props), so the clip choices can be read off.
const calls: string[] = [];
let finishedNow = false;
const CLIPS = ['Idle', 'Walk', 'Run', 'KneelDown', 'Repair', 'KneelUp', 'FishCast', 'FishIdle', 'slash', 'slash2'];
let hand: THREE.Object3D, hip: THREE.Object3D, rod: THREE.Object3D, line: THREE.Object3D;
vi.mock('../model-library', () => ({ canLoadWorldModels: () => true, worldModelReady: () => true, loadWorldModel: () => Promise.resolve(true), loadWorldModels: () => Promise.resolve(), worldModelNow: () => null }));
vi.mock('../folk', () => ({
  createFolk: () => {
    const root = new THREE.Group();
    hand = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); hand.name = 'Prop_SwordHand';
    hip = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()); hip.name = 'Prop_SwordHip';
    rod = new THREE.Group(); rod.name = 'Prop_Rod'; line = new THREE.Group(); line.name = 'Prop_RodLine'; rod.add(line); rod.rotation.z = 0.8;
    root.add(hand, hip, rod);
    return {
      modelId: 'voidpirate', root, height: 2.05, rigged: true, clips: CLIPS, setAct() { throw new Error('setAct on a rich model'); },
      playClip(name: string) { calls.push(name); },
      clipInfo: (n: string) => (CLIPS.includes(n) ? { duration: 1.5, loop: ['Repair', 'Idle', 'Walk', 'FishIdle'].includes(n), speed: 0, impact: 0.5 } : null),
      clipFinished: () => finishedNow, setSpeed() { /* */ }, update() { /* */ }, dispose() { root.removeFromParent(); },
    };
  },
  VILLAGER_MODELS: [],
}));
const { createPirateCharacter } = await import('./model-character');

const make = () => createPirateCharacter({ look: 11, role: 'npc_sailor', owner: 'saltborn', quality: 'low' });
const step = (c: ReturnType<typeof make>, n = 3) => { for (let i = 0; i < n; i++) c.update(0.05, i * 0.05); };
beforeEach(() => { calls.length = 0; finishedNow = false; });

describe('the Void Pirate as your ship\'s sailor', () => {
  it('repairs on one knee: kneels down, works, and gets up again when the job is done', () => {
    const c = make(); step(c);
    c.setPose('repair'); step(c);
    expect(calls.at(-1)).toBe('KneelDown');
    finishedNow = true; step(c, 1); finishedNow = false;
    expect(calls.at(-1)).toBe('Repair');
    step(c, 10); expect(calls.at(-1)).toBe('Repair');            // keeps working while the pose holds
    c.setPose('idle'); step(c, 1);
    expect(calls.at(-1)).toBe('KneelUp');
    step(c, 5); expect(calls.at(-1)).toBe('KneelUp');            // stays on its way up
    finishedNow = true; step(c, 1);
    expect(calls.at(-1)).toBe('Idle');
    c.dispose();
  });

  it('walks straight off a repair without stopping to stand', () => {
    const c = make(); step(c); c.setPose('repair'); step(c); finishedNow = true; step(c, 1); finishedNow = false;
    c.setPose('walk'); step(c, 1);
    expect(calls.at(-1)).toBe('Walk');
    c.dispose();
  });

  it('keeps the sword at the hip for the chores and draws it to fight', () => {
    const c = make(); step(c);
    expect(hand.visible).toBe(false); expect(hip.visible).toBe(true);
    c.setPose('repair'); step(c); expect(hand.visible).toBe(false);
    c.setPose('slash'); step(c); expect(hand.visible).toBe(true); expect(hip.visible).toBe(false);
    c.setPose('idle'); c.setWeapon('cutlass'); c.setDrawn(true); step(c); expect(hand.visible).toBe(c.isDrawn());
    c.dispose();
  });

  it('fishes with the rod: casts, holds the line, casts again after a while, and puts the rod away when done', () => {
    const c = make(); step(c);
    expect(rod.visible).toBe(false);
    c.setPose('fishing'); step(c);
    expect(calls.at(-1)).toBe('FishCast'); expect(rod.visible).toBe(true);
    expect(hand.visible).toBe(false); expect(hip.visible).toBe(true);   // the sword stays sheathed
    finishedNow = true; step(c, 1); finishedNow = false;
    expect(calls.at(-1)).toBe('FishIdle');
    // The line hangs plumb whatever angle the rod is at.
    line.updateWorldMatrix(true, false);
    const q = line.getWorldQuaternion(new THREE.Quaternion());
    expect(Math.abs(q.w)).toBeCloseTo(1, 5);
    for (let i = 0; i < 700 && calls.at(-1) !== 'FishCast'; i++) c.update(0.05, i * 0.05);   // 12-30 s later
    expect(calls.at(-1)).toBe('FishCast');
    c.setPose('idle'); step(c);
    expect(rod.visible).toBe(false); expect(calls.at(-1)).toBe('Idle');
    c.dispose();
  });
});
