import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BOSS_ARENA_ZONE, BOSS_WRECK_CAPTAIN, ISLANDS, zoneSite } from '@ahoy/shared';
import { CaptainView, buildCaptainView, feedCaptainMessage, type CaptainMsg } from './captain-view';
import { worldShake } from './camera-shake';

const site = zoneSite(BOSS_ARENA_ZONE)!, def = ISLANDS.find(i => i.id === site.islandId)!;
const ctx = (dt = 0.016) => ({ t: 0, dt, focus: new THREE.Vector3(), cam: new THREE.Vector3(site.x + 10, 5, site.z + 10), daylight: 1, rain: 0, wind: 0, close: true });
const msg = (event: Record<string, unknown> | null, hp = 520): CaptainMsg => ({ t: 'isl_boss', boss: BOSS_WRECK_CAPTAIN.id, event, hp, maxHp: 520, phase: 1, x: site.x, z: site.z });
const run = (v: CaptainView, sec: number) => { for (let i = 0; i < Math.round(sec / 0.016); i++) v.update(ctx()); };

describe('CaptainView', () => {
  it('is only built for the island with the captain\'s deck', () => {
    expect(buildCaptainView(def, 'high')).not.toBeNull();
    expect(buildCaptainView(ISLANDS.find(i => i.id !== site.islandId)!, 'high')).toBeNull();
  });
  it('stays hidden until the fight starts, then plays the whole fight without trouble', () => {
    let cb: ((m: CaptainMsg) => void) | null = null;
    const v = new CaptainView(def, 'high', c => { cb = c; return () => {}; });
    run(v, 0.2); expect(v.group.visible).toBe(false);
    cb!(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0, cue: '' })); run(v, 0.5);
    expect(v.group.visible).toBe(true); expect(v.look.shown).toBe(true); expect(v.look.lift).toBeLessThan(0.9);
    run(v, 2); expect(v.look.lift).toBe(1); expect(v.look.quake).toBeGreaterThanOrEqual(0);
    // a burst attack: one zone under the burst, gone after the strike
    cb!(msg({ t: 'telegraph', attack: 'slam', seconds: 1.4, radius: 5, yaw: 1, cue: '' })); run(v, 0.6);
    expect(v.look.zones).toBe(1); expect(v.look.action).toBe('slam');
    cb!(msg({ t: 'strike', attack: 'slam', radius: 5, damage: 22 })); run(v, 0.2); expect(v.look.quake).toBeGreaterThan(0.1); run(v, 1.5); expect(v.look.zones).toBe(0);
    // the ranged skill: three marks, three ghost cannonballs that land and burst
    const marks = [{ x: site.x + 4, z: site.z }, { x: site.x - 5, z: site.z + 3 }, { x: site.x, z: site.z - 7 }];
    cb!(msg({ t: 'telegraph', attack: 'ghost_broadside', seconds: 1.5, radius: 2.8, rMark: 2.8, marks, cue: '' })); run(v, 0.5); expect(v.look.zones).toBe(3);
    run(v, 1.05); cb!(msg({ t: 'strike', attack: 'ghost_broadside', radius: 2.8, damage: 13, rMark: 2.8, marks })); run(v, 1.5);
    expect(v.look.zones).toBe(0);
    cb!(msg({ t: 'phase', phase: 2, cue: '' })); run(v, 0.5);
    cb!(msg({ t: 'defeated', text: '' }, 0)); run(v, 4);
    expect(v.group.visible).toBe(false);
    v.dispose(); worldShake.clear();
  });
  it('the message bus only passes the captain\'s messages and dispose unsubscribes', () => {
    const v = new CaptainView(def, 'low'); feedCaptainMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })); run(v, 0.1); expect(v.look.shown).toBe(true);
    const w = new CaptainView(def, 'low'); feedCaptainMessage({ t: 'isl_boss', boss: 'someone_else', event: { t: 'telegraph', attack: 'intro' } }); expect(w.look.shown).toBe(false);
    v.dispose(); w.dispose(); feedCaptainMessage(msg({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 }));
  });
});
