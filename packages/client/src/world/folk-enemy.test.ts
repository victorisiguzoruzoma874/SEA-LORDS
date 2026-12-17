import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FolkEnemyFigure, createFolkEnemy, foeAttackPose } from './folk-enemy';
import type { FolkAct, FolkFigure } from './folk';
import { VILLAGER_MODELS, villagerModel } from './folk';
import { WORLD_MODELS } from './model-library';

function fake(): FolkFigure & { acts: FolkAct[]; updates: number } {
  const root = new THREE.Group(); root.add(new THREE.Mesh(new THREE.BoxGeometry(0.5, 2, 0.4), new THREE.MeshStandardMaterial({ color: 0x884422 })));
  const f = { modelId: 'raider_human' as const, root, height: 2.1, rigged: false, acts: [] as FolkAct[], updates: 0, setAct(a: FolkAct) { f.acts.push(a); }, update() { f.updates++; }, dispose() { root.removeFromParent(); } };
  return f as never;
}

describe('foeAttackPose', () => {
  it('gathers back in the wind-up, drives forward through the strike, then settles to nothing', () => {
    const wind = foeAttackPose(0.8, 0.8 - 1e-6), strike = foeAttackPose(0.8, 0.8 + 0.28 - 1e-6), done = foeAttackPose(0.8, 5);
    expect(wind.pitch).toBeLessThan(-0.15); expect(wind.forward).toBeLessThan(0);                  // sat back on its heels
    expect(strike.pitch).toBeGreaterThan(0.4); expect(strike.forward).toBeGreaterThan(0.25);        // leaning into the blow, a step on
    expect(foeAttackPose(0.8, 0).pitch).toBeCloseTo(0, 6);
    expect(done).toMatchObject({ pitch: 0, twist: 0, forward: 0, sink: 0, phase: 'done' });
    expect(foeAttackPose(0.8, 0.4).phase).toBe('windup'); expect(foeAttackPose(0.8, 0.9).phase).toBe('strike'); expect(foeAttackPose(0.8, 1.3).phase).toBe('recover');
  });
  it('is continuous (no pops) from the first instant to the last', () => {
    for (const w of [0.3, 0.8, 1.4]) {
      let prev = foeAttackPose(w, 0);
      for (let t = 0.005; t < w + 1; t += 0.005) {
        const p = foeAttackPose(w, t);
        for (const k of ['pitch', 'twist', 'forward', 'sink'] as const) expect(Math.abs(p[k] - prev[k]), `${k}@${t.toFixed(3)} w=${w}`).toBeLessThan(0.075);
        prev = p;
      }
    }
  });
});

describe('FolkEnemyFigure', () => {
  it('walks and runs by speed, turns the model with the attack and falls when killed', () => {
    const fig = fake(), f = new FolkEnemyFigure(fig);
    f.drive({ state: 'approach', vel: 1.5, groundY: 0 }); f.update(0.016, 0); expect(fig.acts.at(-1)).toBe('walk');
    f.drive({ state: 'approach', vel: 4.5, groundY: 0 }); f.update(0.016, 0.1); expect(fig.acts.at(-1)).toBe('run');
    f.drive({ state: 'attack', vel: 0, groundY: 0 }); f.telegraph('swing', 0.5);
    expect(f.playing()).toBe('slash');
    for (let i = 0; i < 20; i++) f.update(1 / 30, 0.2);                                   // 0.67 s: strike under way
    expect(f.look.phase).toBe('strike'); expect(f.look.pitch).toBeGreaterThan(0);
    for (let i = 0; i < 40; i++) f.update(1 / 30, 1);
    expect(f.playing()).toBeNull();
    f.play('fall'); for (let i = 0; i < 40; i++) f.update(1 / 30, 2);
    expect(f.look.phase).toBe('dead'); expect(f.playing()).toBe('fall');
    f.stopPlay(); expect(f.playing()).toBeNull();
  });
  it('a hit flinches it and flashes its own materials only', () => {
    const a = fake(), b = fake(); const shared = new THREE.MeshStandardMaterial(); (a.root.children[0] as THREE.Mesh).material = shared; (b.root.children[0] as THREE.Mesh).material = shared;
    const fa = new FolkEnemyFigure(a), fb = new FolkEnemyFigure(b);
    fa.play('stagger'); expect(fa.playing()).toBe('stagger'); fa.setFlash(0.1); fa.update(0.016, 0); fb.update(0.016, 0);
    const mat = (f: THREE.Object3D) => ((f as THREE.Group).children[0] as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(mat(a.root).emissive.r).toBeGreaterThan(0); expect(mat(b.root).emissive.r).toBe(0); expect(shared.emissive.r).toBe(0);
  });
  it('stays out of the way until the model has loaded (null: the code-built humanoid is drawn)', () => { expect(createFolkEnemy('raider_human', 'x')).toBeNull(); });
});

describe('the new static people in the cast', () => {
  it('the models exist in the library and the old man walks the villages as villager, farmer and elder', () => {
    expect(WORLD_MODELS.medieval_peasant.size).toBeGreaterThan(1.5); expect(WORLD_MODELS.raider_human.size).toBeGreaterThan(1.5);
    expect(VILLAGER_MODELS).toContain('medieval_peasant');
    const seen = new Set(Array.from({ length: 200 }, (_, i) => villagerModel(`isle.village.v${i}`, 'elder')));
    expect(seen.has('medieval_peasant') && seen.has('dwarf_runesmith')).toBe(true);
    for (const role of ['fisher', 'guard', 'merchant'] as const) expect(Array.from({ length: 60 }, (_, i) => villagerModel(`x${i}`, role))).not.toContain('medieval_peasant');
  });
});
