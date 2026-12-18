// The shipped Void Pirate file through the real model library (Node: fetch, Request and the image element are stubbed; textures are not decoded).
// @ts-ignore
import { readFileSync } from 'node:fs';
// @ts-ignore
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

const PUBLIC = fileURLToPath(new URL('../../public', import.meta.url));
vi.stubGlobal('window', globalThis);
vi.stubGlobal('self', globalThis);
vi.stubGlobal('document', { createElementNS: () => ({ style: {}, width: 1, height: 1, addEventListener(t: string, cb: () => void) { if (t === 'load') setTimeout(cb, 0); }, removeEventListener() { /* */ }, set src(_v: string) { /* */ } }) });
vi.stubGlobal('ProgressEvent', class { constructor(public type: string, public init?: object) { /* */ } });
vi.stubGlobal('Request', class { constructor(public url: string) { /* */ } });
vi.stubGlobal('fetch', async (req: { url: string }) => new Response(readFileSync(PUBLIC + req.url)));
const lib = await import('./model-library');

beforeAll(async () => { expect(await lib.loadWorldModel('voidpirate')).toBe(true); }, 60000);

describe('the Void Pirate in the model library', () => {
  it('stands at its registry height with its feet on the ground: the sword does not count toward its size', () => {
    expect(lib.worldModelSize('voidpirate')!.y).toBeCloseTo(2.05, 2);
    const inst = lib.worldModelNow('voidpirate')!;
    inst.root.updateMatrixWorld(true);
    const box = new THREE.Box3(), v = new THREE.Vector3();
    inst.root.traverse(o => { const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh) return; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); m.applyBoneTransform(i, v); box.expandByPoint(v.applyMatrix4(m.matrixWorld)); } });
    expect(box.min.y).toBeGreaterThan(-0.03); expect(box.min.y).toBeLessThan(0.05);
  });

  it('carries the Dwarven Sword twice, in the right hand and at the hip, as steel', () => {
    const inst = lib.worldModelNow('voidpirate')!;
    const hand = inst.root.getObjectByName('Prop_SwordHand')!, hip = inst.root.getObjectByName('Prop_SwordHip')!;
    expect(hand.parent!.name).toBe('mixamorigRightHand'); expect(hip.parent!.name).toBe('mixamorigHips');
    const mat = (hand as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(mat.metalness).toBeGreaterThan(0.5); expect(mat.map).toBeTruthy();
    // A blade a little under half the figure: about 0.9 m.
    inst.root.updateMatrixWorld(true);
    const len = new THREE.Box3().setFromObject(hand).getSize(new THREE.Vector3()).length();
    expect(len).toBeGreaterThan(0.75); expect(len).toBeLessThan(1.15);
  });

  it('has its own repair (kneel down, work, get up) and the Paladin clip set', () => {
    const inst = lib.worldModelNow('voidpirate')!;
    expect(inst.clipInfo('KneelDown')!.loop).toBe(false); expect(inst.clipInfo('KneelUp')!.loop).toBe(false);
    expect(inst.clipInfo('Repair')!.loop).toBe(true); expect(inst.clipInfo('Repair')!.duration).toBeGreaterThan(6);
    for (const n of ['Idle', 'Walk', 'Run', 'LookAround', 'slash', 'slash2', 'bayonetStab', 'hitReact', 'reactLarge', 'axeSpin', 'axeCombo', 'heavySlash']) expect(inst.clipInfo(n), n).not.toBeNull();
    expect(inst.clipInfo('Walk')!.speed).toBeGreaterThan(1.2); expect(inst.clipInfo('Walk')!.speed).toBeLessThan(3);
  });

  it('fishes with its own clips and a rod in the right hand, the line hanging from the tip', () => {
    const inst = lib.worldModelNow('voidpirate')!;
    expect(inst.clipInfo('FishCast')!.loop).toBe(false); expect(inst.clipInfo('FishCast')!.duration).toBeGreaterThan(8);
    expect(inst.clipInfo('FishIdle')!.loop).toBe(true);
    const rod = inst.root.getObjectByName('Prop_Rod')!, line = inst.root.getObjectByName('Prop_RodLine')!;
    expect(rod.parent!.name).toBe('mixamorigRightHand'); expect(line.parent).toBe(rod);
    inst.play('FishIdle', 0); inst.update(1); inst.root.updateMatrixWorld(true);
    // Held out ahead and up: the tip (the line's pivot) is in front of the hips and above the hand.
    const tip = line.getWorldPosition(new THREE.Vector3()), hand = rod.parent!.getWorldPosition(new THREE.Vector3());
    expect(tip.z).toBeGreaterThan(hand.z + 0.8); expect(tip.y).toBeGreaterThan(hand.y + 0.3);
  });

  it('goes down on one knee to repair: the hips drop and come back up', () => {
    const inst = lib.worldModelNow('voidpirate')!, hips = inst.root.getObjectByName('mixamorigHips')!, p = new THREE.Vector3();
    const hipsAt = (clip: string, t: number): number => { inst.play(clip, 0, { once: true, restart: true }); inst.update(t); inst.root.updateMatrixWorld(true); return hips.getWorldPosition(p).y; };
    const standing = hipsAt('Idle', 0.5);
    expect(hipsAt('KneelDown', 1.55)).toBeLessThan(standing * 0.7);
    expect(hipsAt('Repair', 3)).toBeLessThan(standing * 0.7);
    expect(hipsAt('KneelUp', 2.15)).toBeGreaterThan(standing * 0.9);
  });
});
