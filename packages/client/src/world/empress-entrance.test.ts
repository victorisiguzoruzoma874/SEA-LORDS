import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { altarCave, EMPRESS_ID } from '@ahoy/shared';
import { EmpressView } from './empress-view';

function make(q: 'low' | 'medium' | 'high' = 'high') {
  const cave = altarCave()!; let cb: ((m: unknown) => void) | null = null; const shakes: number[] = [];
  const v = new EmpressView(cave, q, c => { cb = c; return () => {}; }, a => shakes.push(a));
  const root = new THREE.Scene(); root.add(v.group);
  const ax = v.anchor.x, az = v.anchor.z, cam = new THREE.PerspectiveCamera();
  const send = (event: unknown) => cb!({ t: 'isl_boss', boss: EMPRESS_ID, hp: 360, maxHp: 360, phase: 1, x: ax, z: az, event });
  const tick = (sec: number) => { for (let i = 0; i < Math.round(sec / 0.016); i++) v.update(i * 0.016, 0.016, null, cam); };
  return { v, send, tick, shakes, ax, az, root };
}
const priv = (v: EmpressView) => v as unknown as { alpha: number; body: THREE.Group; mats: THREE.MeshStandardMaterial[]; intro: unknown; entr: unknown };

describe('EmpressView', () => {
  it('keeps the world-space effects in a static frame: a mark sigil sits ON its mark, wherever she floats', () => {
    const { v, send, tick, ax, az, root } = make();
    send({ t: 'telegraph', attack: 'light_orbs', seconds: 1.1, radius: 2.2, rMark: 2.2, marks: [{ x: ax + 5, z: az }], cue: '' }); tick(0.2);
    root.updateMatrixWorld(true); let found = false;
    v.group.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh && m.visible && m.renderOrder === 4) { const p = new THREE.Vector3(); m.getWorldPosition(p); if (Math.abs(p.x - (ax + 5)) < 0.01 && Math.abs(p.z - az) < 0.01) found = true; } });
    expect(found).toBe(true);
  });
  it('the entrance fades her in and lifts her out of the floor smoothly, then restores opaque materials', () => {
    for (const q of ['low', 'high'] as const) {
      const { v, send, tick, shakes } = make(q), P = priv(v);
      send({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0, cue: '' });
      const ys: number[] = [], as: number[] = [];
      for (let i = 0; i < 46; i++) { tick(0.05); ys.push(P.body.position.y); as.push(P.alpha); }
      for (let i = 1; i < ys.length; i++) { expect(Math.abs(ys[i]! - ys[i - 1]!)).toBeLessThan(0.8); expect(as[i]!).toBeGreaterThanOrEqual(as[i - 1]! - 1e-9); }
      expect(ys[2]!).toBeLessThan(ys[ys.length - 1]!);
      expect(P.alpha).toBe(1); expect(P.intro).toBeNull(); expect(P.entr).toBeNull();
      expect(shakes.length).toBeGreaterThan(0); expect(shakes.every(a => a >= 0 && a <= 1.01)).toBe(true);
      v.dispose();
    }
  });
  it('a shard volley launches its bolts in the telegraph and lands them once', () => {
    const { v, send, tick, ax, az } = make();
    const marks = [1, 2, 3].map(i => ({ x: ax + 4 + i * 2, z: az }));
    send({ t: 'telegraph', attack: 'feather_volley', seconds: 1.4, radius: 1.6, rMark: 1.6, marks, cue: '' }); tick(0.3);
    expect((v as unknown as { volleyAimed: boolean }).volleyAimed).toBe(true);
    tick(1.2); send({ t: 'strike', attack: 'feather_volley', radius: 1.6, damage: 9, rMark: 1.6, marks }); tick(1);
    expect((v as unknown as { volleyAimed: boolean }).volleyAimed).toBe(false);
  });
});
