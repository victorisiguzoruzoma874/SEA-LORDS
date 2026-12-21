import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { EnemyView } from '@ahoy/shared';
import { EnemyViews, poseForState, setEnemyGroundOverride, CAPTAIN_ENTRANCE_SEC } from './enemies-view';

const view = (id: string, o: Partial<EnemyView> = {}): EnemyView => ({ id, archetype: 'raider', x: 3, z: 4, heading: 0, hp: 60, maxHp: 60, state: 'idle', ...o });

/** The enemy figures in the group (it also holds the always-built blood and dust particle groups). */
const figs = (v: EnemyViews) => v.group.children.filter((c) => c.name !== 'blood-fx' && c.name !== 'hushwater-dust');
describe('EnemyViews', () => {
  it('creates, moves and removes figures to match snapshots', () => {
    const v = new EnemyViews('low', (x) => x * 0.1);
    v.sync([view('a'), view('b', { archetype: 'brute', x: -2 })]);
    expect(v.count()).toBe(2); expect(figs(v)).toHaveLength(2);
    expect(v.position('a')!.y).toBeGreaterThan(2); // head above terrain at x=3
    v.sync([view('a', { x: 5 })]); expect(v.count()).toBe(1); expect(v.has('b')).toBe(false);
    for (let i = 0; i < 60; i++) v.update(0.016, i * 0.016);
    expect(v.position('a')!.x).toBeCloseTo(5, 0);
    v.dispose(); expect(v.count()).toBe(0);
  });
  it('brutes render larger than raiders', () => {
    const v = new EnemyViews('low');
    v.sync([view('r'), view('b', { archetype: 'brute' })]);
    expect(v.position('b')!.y).toBeGreaterThan(v.position('r')!.y * 1.15); v.dispose();
  });
  it('a telegraph plays the enemy attack clip, a kill drops it and holds', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]); v.update(0.016, 0);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'a', attackId: 'slash', kind: 'melee', windupSec: 0.45, reach: 1.8, halfArc: 0.6 });
    expect(figs(v)).toHaveLength(1);
    v.onEvent({ t: 'combat_enemy_died', enemyId: 'a', archetype: 'raider', lootTable: 'enemy.wreck_raider', x: 3, z: 4, killerId: 'p' });
    for (let i = 0; i < 100; i++) v.update(0.016, i * 0.016);
    v.sync([view('a', { state: 'dead', hp: 0 })]); for (let i = 0; i < 100; i++) v.update(0.016, 2 + i * 0.016);
    expect(v.has('a')).toBe(true); v.dispose();
  });
  it('hits flash the enemy and decay; unknown ids are ignored', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]);
    v.onEvent({ t: 'combat_hit', attackerId: 'p', targetId: 'a', targetKind: 'enemy', damage: 9, crit: false, blocked: false, parried: false, guardBroken: false, staggered: true, knockback: 1, killed: false });
    expect(v.flash('a')).toBeGreaterThan(0); v.update(0.2, 0); expect(v.flash('a')).toBe(0);
    expect(() => v.onEvent({ t: 'combat_telegraph', enemyId: 'zzz', attackId: 'x', kind: 'melee', windupSec: 1, reach: 1, halfArc: 1 })).not.toThrow();
    v.dispose();
  });
  it('picks stance poses from AI state', () => {
    expect(poseForState('idle', false, false)).toBe('idle'); expect(poseForState('approach', true, true)).toBe('run');
    expect(poseForState('investigate', true, false)).toBe('walk'); expect(poseForState('stagger', false, false)).toBe('stagger'); expect(poseForState('dead', false, false)).toBe('fall'); expect(poseForState('attack', false, false)).toBe('guard');
  });
});

describe('EnemyViews hit feedback', () => {
  const hit = (target: string, o: Record<string, unknown> = {}) => ({ t: 'combat_hit' as const, attackerId: 'p', targetId: target, targetKind: 'enemy' as const, damage: 9, crit: false, blocked: false, parried: false, guardBroken: false, staggered: false, knockback: 0, killed: false, ...o });
  const settle = (v: EnemyViews, sec: number) => { for (let i = 0; i < sec * 60; i++) v.update(1 / 60, i / 60); };
  const bloodOf = (v: EnemyViews) => v.group.children.find((c) => c.name === 'blood-fx') as THREE.Group | undefined;
  const live = (v: EnemyViews) => { const g = bloodOf(v); return g ? (g.children[0] as THREE.Points).visible : false; };

  it('a successful hit sprays blood away from the attacker and steps the enemy back, then it returns to the server position', () => {
    const v = new EnemyViews('high'); v.attackerPos = () => ({ x: 3, z: 0 });   // attacker is at -z... of the enemy at (3, 4): straight below
    v.sync([view('a')]); settle(v, 0.5);
    const e = figs(v)[0] as THREE.Object3D; const z0 = e.position.z;
    v.onEvent(hit('a'));
    expect(live(v)).toBe(true);
    let maxPush = 0; for (let i = 0; i < 30; i++) { v.update(1 / 60, 1); maxPush = Math.max(maxPush, e.position.z - z0); }
    expect(maxPush).toBeGreaterThan(0.2); expect(maxPush).toBeLessThan(0.45);   // away from the attacker (+z), ~0.34 m at the peak
    settle(v, 0.6); expect(e.position.z).toBeCloseTo(4, 2); expect(e.rotation.x).toBe(0);
    settle(v, 1); expect(live(v)).toBe(false);   // droplets are gone, nothing is left behind
    v.dispose();
  });
  it('heavy enemies rock a third as far', () => {
    const peak = (arch: 'raider' | 'silverback') => {
      const v = new EnemyViews('low'); v.attackerPos = () => ({ x: 3, z: 0 }); v.sync([view('a', { archetype: arch })]); settle(v, 0.6);
      const e = figs(v)[0]; const z0 = e.position.z; v.onEvent(hit('a'));
      let m = 0; for (let i = 0; i < 20; i++) { v.update(1 / 60, 2); m = Math.max(m, e.position.z - z0); } v.dispose(); return m;
    };
    const small = peak('silverback'), big = peak('raider');
    expect(small).toBeGreaterThan(0.02); expect(small).toBeLessThan(big * 0.5);
  });
  it('blocked, parried and zero-damage hits neither flash, bleed nor stagger; a kill bleeds but does not stagger', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]); settle(v, 0.3);
    for (const o of [{ blocked: true }, { parried: true }, { damage: 0 }]) { v.onEvent(hit('a', o)); expect(v.flash('a')).toBe(0); expect(live(v)).toBe(false); }
    v.onEvent(hit('a', { killed: true })); expect(v.flash('a')).toBeGreaterThan(0); expect(live(v)).toBe(true);
    v.dispose();
  });
  it('the flash really tints a humanoid (a per-figure material clone with white emissive) and restores the shared material', () => {
    const v = new EnemyViews('low'); v.sync([view('a')]); v.update(0.016, 0);
    const meshes: THREE.Mesh[] = []; (figs(v)[0] as THREE.Object3D).traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    const orig = meshes.map((m) => m.material);
    v.onEvent(hit('a')); v.update(0.016, 0.1);
    const flashed = meshes.filter((m, i) => m.material !== orig[i]);
    expect(flashed.length).toBeGreaterThan(0); expect(((flashed[0].material as THREE.MeshStandardMaterial).emissive.r)).toBeGreaterThan(0.3);
    settle(v, 0.3); expect(meshes.every((m, i) => m.material === orig[i])).toBe(true);
    v.dispose();
  });
  it('wraiths bleed pale ectoplasm, snakes green sap', () => {
    for (const arch of ['wraith', 'snake'] as const) { const v = new EnemyViews('low'); v.sync([view('w', { archetype: arch })]); v.update(0.016, 0); v.onEvent(hit('w')); expect(live(v)).toBe(true); v.dispose(); }
  });
});

describe('EnemyViews boarding fight', () => {
  const settle = (v: EnemyViews, sec: number, t0 = 0) => { for (let i = 0; i < sec * 60; i++) v.update(1 / 60, t0 + i / 60); };
  const hit = (target: string, o: Record<string, unknown> = {}) => ({ t: 'combat_hit' as const, attackerId: 'p', targetId: target, targetKind: 'enemy' as const, damage: 9, crit: false, blocked: false, parried: false, guardBroken: false, staggered: false, knockback: 0, killed: false, ...o });
  it('the deck override applies to bf: ids only, and null falls back to the terrain', () => {
    const v = new EnemyViews('low', () => 0);
    setEnemyGroundOverride((_x, _z, id) => (id === 'bf:2' ? null : 5));
    try {
      v.sync([view('bf:1', { archetype: 'boarder' }), view('bf:2', { archetype: 'boarder' }), view('w1')]); settle(v, 3);
      const y = (id: string) => v.position(id)!.y;   // the head: terrain 0 under w1 and bf:2, the deck at 5 under bf:1
      expect(y('bf:1')).toBeGreaterThan(y('bf:2') + 4); expect(y('w1')).toBeCloseTo(y('bf:2'), 1);
    } finally { setEnemyGroundOverride(null); v.dispose(); }
    const w = new EnemyViews('low', () => 0); w.sync([view('bf:3', { archetype: 'boarder' })]); settle(w, 1);
    expect(w.position('bf:3')!.y).toBeLessThan(3); w.dispose();
  });
  it('a boarder telegraph plays its clip; a stabber plays the bayonet stab', () => {
    const v = new EnemyViews('low'); v.sync([view('bf:a', { archetype: 'boarder_stabber', state: 'approach' })]); settle(v, 0.1);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'bf:a', attackId: 'stab', kind: 'melee', windupSec: 0.4, reach: 1.7, halfArc: 0.6 });
    expect(v.playingOf('bf:a')).toBe('bayonetStab'); v.dispose();
  });
  it('boarding enemies flinch on a hit and reel on a stagger; island humans flinch like the ship crews and animals recoil', () => {
    const v = new EnemyViews('low'); v.sync([view('bf:a', { archetype: 'boarder', state: 'approach' }), view('isl', { archetype: 'wolf', state: 'approach' }), view('man', { archetype: 'raider', state: 'approach' })]); settle(v, 0.1);
    v.onEvent(hit('bf:a')); expect(v.playingOf('bf:a')).toBe('hitReact');
    v.onEvent(hit('bf:a', { staggered: true })); expect(v.playingOf('bf:a')).toBe('reactLarge');
    v.onEvent(hit('isl')); expect(v.playingOf('isl')).toBe('stagger');   // a creature recoils from a clean hit
    v.onEvent(hit('man')); expect(v.playingOf('man')).toBe('hitReact');
    v.dispose();
  });
  it('a defender winding up is not interrupted by a scratch', () => {
    const v = new EnemyViews('low'); v.sync([view('bf:a', { archetype: 'boarder', state: 'attack', windup: 0.3 })]); settle(v, 0.1);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'bf:a', attackId: 'slash', kind: 'melee', windupSec: 0.5, reach: 1.9, halfArc: 0.6 });
    v.onEvent(hit('bf:a')); expect(v.playingOf('bf:a')).toBe('slash'); v.dispose();
  });
  it('the dead fall, stay down and never swing again', () => {
    const v = new EnemyViews('low'); v.sync([view('bf:a', { archetype: 'boarder_brute', state: 'approach' })]); settle(v, 0.1);
    v.sync([view('bf:a', { archetype: 'boarder_brute', state: 'dead', hp: 0 })]); expect(v.playingOf('bf:a')).toBe('fall');
    v.onEvent({ t: 'combat_telegraph', enemyId: 'bf:a', attackId: 'overhead', kind: 'melee', windupSec: 1.1, reach: 2.5, halfArc: 0.9 });
    v.onEvent(hit('bf:a')); settle(v, 2); expect(v.playingOf('bf:a')).toBe('fall'); v.dispose();
  });
  it('the captain is bigger than a sailor, taunts through his entrance, then fights; his attacks map to his clips', () => {
    const v = new EnemyViews('low');
    v.sync([view('bf:c', { archetype: 'ship_captain', state: 'idle' }), view('bf:s', { archetype: 'boarder' })]); settle(v, 0.1);
    expect(v.playingOf('bf:c')).toBe('axeTaunt');
    expect(v.position('bf:c')!.y).toBeGreaterThan(v.position('bf:s')!.y * 1.1);
    expect(v.group.getObjectByName('boss-ring')).toBeTruthy();
    settle(v, CAPTAIN_ENTRANCE_SEC + 0.5, 0.1);
    v.sync([view('bf:c', { archetype: 'ship_captain', state: 'approach' })]); settle(v, 0.2, 4);
    v.onEvent({ t: 'combat_telegraph', enemyId: 'bf:c', attackId: 'spin', kind: 'melee', windupSec: 0.9, reach: 3.3, halfArc: 3.14 });
    expect(v.playingOf('bf:c')).toBe('axeSpin');
    v.dispose();
  });
});
