// The shipped Paladin file through the real model library (Node: fetch, Request and the image element are stubbed; textures are not decoded).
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
const { createFolk } = await import('./folk');

beforeAll(async () => { expect(await lib.loadWorldModel('paladin')).toBe(true); }, 60000);

describe('the Paladin in the model library', () => {
  it('stands 2.1 m tall with its feet on the ground and its hips over the origin', () => {
    const size = lib.worldModelSize('paladin')!;
    expect(size.y).toBeCloseTo(2.1, 2);
    const inst = lib.worldModelNow('paladin')!;
    inst.root.updateMatrixWorld(true);
    const hips = inst.root.getObjectByName('mixamorigHips')!.getWorldPosition(new THREE.Vector3());
    expect(Math.abs(hips.x)).toBeLessThan(0.02); expect(Math.abs(hips.z)).toBeLessThan(0.02);
    const box = new THREE.Box3(), v = new THREE.Vector3();
    inst.root.traverse(o => { const m = o as THREE.SkinnedMesh; if (!m.isSkinnedMesh) return; const p = m.geometry.attributes.position; for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); m.applyBoneTransform(i, v); box.expandByPoint(v.applyMatrix4(m.matrixWorld)); } });
    expect(box.min.y).toBeGreaterThan(-0.03); expect(box.min.y).toBeLessThan(0.05);
  });

  it('carries every animation, each with what the game needs to time it', () => {
    const inst = lib.worldModelNow('paladin')!;
    for (const n of ['Idle', 'Walk', 'Run', 'LookAround', 'Squat', 'slash', 'slash2', 'slashJump', 'bayonetStab', 'daggerStab', 'hitReact', 'reactLarge', 'axeDown', 'axeBackhand', 'axeSpin', 'axeKick', 'axeLeap', 'axeLeap2', 'axeCombo', 'axeCombo1b', 'axeCombo2a', 'axeCombo2b', 'axeCombo2c', 'axeCombo3a', 'axeCombo3b', 'heavySlash']) {
      const i = inst.clipInfo(n)!;
      expect(i, n).not.toBeNull(); expect(i.duration, n).toBeGreaterThan(0.3);
      if (!i.loop && /^(slash|axe|bayonet|dagger|heavy)/.test(n)) { expect(i.impact, n).toBeGreaterThan(0.05); expect(i.impact!, n).toBeLessThan(i.duration); }
    }
    expect(inst.clips).toEqual(expect.arrayContaining(['Attack', 'WalkLook']));   // the base names answer too
    expect(inst.clipInfo('Attack')).toEqual(inst.clipInfo('slash'));
    // Walk and run speeds are metres per second at the model's size: a believable human pace.
    expect(inst.clipInfo('Walk')!.speed).toBeGreaterThan(1.2); expect(inst.clipInfo('Walk')!.speed).toBeLessThan(3);
    expect(inst.clipInfo('Run')!.speed).toBeGreaterThan(inst.clipInfo('Walk')!.speed * 2);
  });

  it('plays a one-shot through and reports it finished, replays it on request, and holds a frozen one', () => {
    const inst = lib.worldModelNow('paladin')!, d = inst.clipInfo('slash')!.duration;
    inst.play('slash', 0, { once: true });
    inst.update(d * 0.5); expect(inst.finished()).toBe(false);
    inst.update(d * 0.6); expect(inst.finished()).toBe(true);
    inst.play('slash', 0, { once: true, restart: true }); expect(inst.finished()).toBe(false);
    inst.play('reactLarge', 0, { once: true, freezeAt: 0.5 }); inst.update(0.3); expect(inst.finished()).toBe(false); inst.update(0.4); expect(inst.finished()).toBe(true);
    inst.play('Walk', 0); expect(inst.finished()).toBe(false);
  });

  it('moves the hips with the clip: a stab leans the body, and nothing in any clip leaves the figure far from the ground', () => {
    const inst = lib.worldModelNow('paladin')!, hips = inst.root.getObjectByName('mixamorigHips')!, p = new THREE.Vector3();
    let minY = 9, maxY = 0;
    // Loops stay on the spot; a leap may carry the body a metre or so.
    for (const n of inst.clips) {
      inst.play(n, 0, { once: true, restart: true });
      for (let t = 0; t < (inst.clipInfo(n)?.duration ?? 1); t += 0.1) { inst.update(0.1); inst.root.updateMatrixWorld(true); hips.getWorldPosition(p); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); expect(Number.isFinite(p.x + p.y + p.z), n).toBe(true); expect(Math.hypot(p.x, p.z), `${n} drifts`).toBeLessThan(inst.clipInfo(n)!.loop ? 0.6 : 1.5); }
    }
    expect(minY).toBeGreaterThan(0.2); expect(maxY).toBeLessThan(2.4);
  });

  it('is a folk figure with the clip API the characters use', () => {
    const fig = createFolk('paladin', 0.3)!;
    expect(fig.clips.length).toBeGreaterThan(20); expect(fig.height).toBeCloseTo(2.1, 2);
    fig.playClip('axeSpin', { once: true, speed: 1.2 }); fig.update(0.1, 0.1); expect(fig.clipFinished()).toBe(false);
    fig.update(2, 2.1); expect(fig.clipFinished()).toBe(true);
  });
});
