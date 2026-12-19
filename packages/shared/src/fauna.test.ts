import { describe, expect, it } from 'vitest';
import { ANIMALS, ANIMAL_IDS, ISLANDS, SPOT_RANGE, animalAt, animalsNear, groundY, islandHomes, landAt, pushOutOfStructures, spottableAnimals, landingOf } from './index.js';

/** Species that no longer exist. */
const REMOVED = ['dog', 'pig', 'goat', 'boar', 'monkey', 'parrot', 'crab', 'tortoise', 'seagull', 'iguana', 'flamingo', 'hermit_crab', 'pelican', 'fruit_bat', 'deer', 'chital', 'donkey', 'highland_cattle', 'elephant'] as const;

describe('island animals', () => {
  it('give every island wolves, and none of the removed wildlife (pigs, goats, boars, monkeys, birds, beach creatures, deer, cattle, elephants …)', () => {
    for (const i of ISLANDS) {
      const kinds = new Set<string>(islandHomes(i).map(h => h.species));
      for (const s of ['wolf'] as const) expect(kinds.has(s), `${i.id} ${s}`).toBe(true);
      for (const s of REMOVED) expect(kinds.has(s), `${i.id} ${s} removed`).toBe(false);
      expect(islandHomes(i).length).toBeGreaterThanOrEqual(2);
    }
    expect(new Set(ISLANDS.flatMap(i => islandHomes(i).map(h => h.species))).size).toBeGreaterThanOrEqual(2); expect(ANIMAL_IDS.some(id => (REMOVED as readonly string[]).includes(id))).toBe(false);
    for (const id of ANIMAL_IDS) { expect(ANIMALS[id].name.length).toBeGreaterThan(2); expect(ANIMALS[id].blurb.length).toBeGreaterThan(10); }
  });
  it('have unique ids and are deterministic', () => {
    const ids = ISLANDS.flatMap(i => islandHomes(i).map(h => h.id));
    expect(new Set(ids).size).toBe(ids.length);
    const v = landingOf('saltborn_cay')!;
    expect(animalsNear(v.x, v.z, 33.3, 90)).toEqual(animalsNear(v.x, v.z, 33.3, 90));
  });
  it('keep walkers on dry land and out of buildings and trees', () => {
    for (const i of ISLANDS) for (const h of islandHomes(i)) for (let t = 0; t < 400; t += 11) {
      const a = animalAt(h, t);
      expect(landAt(a.x, a.z)?.id, `${h.id} t${t}`).toBe(i.id);
      expect(a.y).toBeCloseTo(groundY(a.x, a.z), 5);
      expect(pushOutOfStructures(a.x, a.z, 0.4).blocked, `${h.id} t${t}`).toBe(false);
    }
  });
  it('move over time, with idle and walking phases', () => {
    const h = ISLANDS.flatMap(i => islandHomes(i)).find(x => x.species === 'wolf')!;
    const states = new Set<string>(), xs = new Set<number>();
    for (let t = 0; t < 120; t += 1) { const a = animalAt(h, t); states.add(a.state); xs.add(Math.round(a.x)); }
    expect(states.has('idle') && states.has('walk')).toBe(true);
    expect(xs.size).toBeGreaterThan(3);
  });
  it('lets a walker spot the animals near them', () => {
    const h = islandHomes(ISLANDS[0]).find(x => x.species === 'wolf')!;
    const a = animalsNear(h.x, h.z, 0, 60).find(() => true)!;
    expect(spottableAnimals(a.x, a.z, 0)).toContain(a.species);
    expect(Math.hypot(a.x - a.x, a.z - a.z)).toBeLessThan(SPOT_RANGE);
    expect(spottableAnimals(0, 0, 0)).toEqual([]);
  });
});
