import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ANIMALS, ISLANDS, animalMood, composeAtmosphere, islandHomes, type AtmosphereState } from '@ahoy/shared';
import { AnimalLayer, animateModel, approach, buildAnimalModel, restScale } from './animals';

const day = composeAtmosphere(0.5, 0, 0), night = composeAtmosphere(0, 0, 0), rain = composeAtmosphere(0.5, 2, 0), storm = composeAtmosphere(0.5, 3, 0);
const village = (() => { const h = ISLANDS.flatMap(i => islandHomes(i)).find(x => x.species === 'wolf')!; return { x: h.x, z: h.z }; })();   // where a wolf den is

describe('rest and hunch', () => {
  it('squashes a sleeping animal down, a hunched one a little, and leaves an awake one alone', () => {
    expect(restScale(0, 0)).toEqual({ y: 1, xz: 1 });
    expect(restScale(1, 0).y).toBeLessThan(0.65);
    expect(restScale(0, 1).y).toBeLessThan(1);
    expect(restScale(0, 1).y).toBeGreaterThan(restScale(1, 0).y);
    expect(restScale(9, 9)).toEqual(restScale(1, 1));
  });
  it('eases toward a target without overshooting', () => {
    let v = 0;
    for (let i = 0; i < 100; i++) { const n = approach(v, 1, 0.1, 2.2); expect(n).toBeGreaterThanOrEqual(v); expect(n).toBeLessThanOrEqual(1); v = n; }
    expect(v).toBeGreaterThan(0.99);
    expect(approach(0.3, 1, -1, 2)).toBe(0.3);
  });
  it('puts a sleeping animal\'s head down, folds its wings and stops it watching the player', () => {
    for (const sp of ['wolf', 'oathbreaker'] as const) {
      const awake = buildAnimalModel(sp), asleep = buildAnimalModel(sp);
      animateModel(awake, { t: 1, state: 'idle', seed: 0.3, near: 0, look: 0 });
      animateModel(asleep, { t: 1, state: 'idle', seed: 0.3, near: 1, look: 0.8, rest: 1, hunch: 0 });
      const head = (m: typeof awake) => m.parts.find(p => p.spec.anim === 'head')!.mesh.rotation;
      expect(head(asleep).x).toBeGreaterThan(head(awake).x - 1e-9);
      expect(head(asleep).y).toBe(0);
      expect(head(asleep).x).toBeGreaterThan(0.9);
      for (const p of asleep.parts.filter(p => p.spec.anim === 'wing')) expect(Math.abs(p.mesh.rotation.z)).toBeLessThan(0.2);
    }
  });
});

describe('the layer follows the atmosphere', () => {
  const upd = (layer: AnimalLayer, t: number, atmo: AtmosphereState | null) => layer.update({ t, worldT: t, focus: { x: village.x, z: village.z }, self: null, quality: 'high', atmo });
  const entries = (layer: AnimalLayer) => (layer as unknown as { active: Map<string, { asleep: boolean; sheltering: boolean; rest: number; hunch: number; fade: number; leaving: boolean; model: { species: string } }> }).active;
  const run = (layer: AnimalLayer, atmo: AtmosphereState | null, from: number, secs: number) => { for (let i = 0; i < secs * 10; i++) upd(layer, from + i * 0.1, atmo); return from + secs; };

  it('lets wolves lie up by day and hunt at night, easing between the two', () => {
    const layer = new AnimalLayer(new THREE.Scene());
    let t = run(layer, day, 0, 8);
    const wolves = () => [...entries(layer).values()].filter(e => e.model.species === 'wolf');
    expect(wolves().length).toBeGreaterThan(0);
    expect(wolves().every(e => e.asleep && e.rest > 0.95)).toBe(true);
    t = run(layer, night, t, 0.5);
    const mid = wolves().map(e => e.rest);
    expect(mid.every(r => r > 0 && r < 1)).toBe(true); // half way: it eases, it does not pop
    t = run(layer, night, t, 6);
    expect(wolves().every(e => !e.asleep && e.rest < 0.05)).toBe(true);
    run(layer, day, t, 8);
    expect(wolves().every(e => e.asleep && e.rest > 0.95)).toBe(true);
    layer.dispose();
  });
  it('tucks wolves in against the rain, hunched', () => {
    const layer = new AnimalLayer(new THREE.Scene());
    run(layer, rain, 0, 8);
    const wolves = [...entries(layer).values()].filter(e => e.model.species === 'wolf');
    expect(wolves.length).toBeGreaterThan(0);
    expect(wolves.every(e => e.sheltering && e.hunch > 0.9)).toBe(true);
    layer.dispose();
  });
  it('matches the shared moods for every species it draws', () => {
    const layer = new AnimalLayer(new THREE.Scene());
    run(layer, night, 0, 5);
    for (const e of entries(layer).values()) {
      const m = animalMood(e.model.species as keyof typeof ANIMALS, night);
      if (!ANIMALS[e.model.species as keyof typeof ANIMALS].flies) expect(e.asleep).toBe(!m.awake);
    }
    layer.dispose();
  });
  it('is unchanged without an atmosphere (nobody sleeps or shelters)', () => {
    const layer = new AnimalLayer(new THREE.Scene());
    run(layer, null, 0, 3);
    expect([...entries(layer).values()].every(e => !e.asleep && !e.sheltering)).toBe(true);
    layer.dispose();
  });
});
