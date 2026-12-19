import { describe, expect, it } from 'vitest';
import { DIVE, SPECIES_IDS } from '@ahoy/shared';
import { breathState, newSpecies, parseDiscovered } from './dive';

describe('dive UI helpers', () => {
  it('reads saved discoveries, dropping junk', () => {
    expect(parseDiscovered(null)).toEqual([]);
    expect(parseDiscovered('not json')).toEqual([]);
    expect(parseDiscovered('{"a":1}')).toEqual([]);
    expect(parseDiscovered('["turtle","dragon","manta_ray"]')).toEqual(['turtle', 'manta_ray']);
  });
  it('finds only the species that are new, once', () => {
    const known = new Set(['turtle'] as const);
    expect(newSpecies(known, ['turtle', 'dolphin', 'dolphin'])).toEqual(['dolphin']);
    expect(newSpecies(new Set(SPECIES_IDS), SPECIES_IDS)).toEqual([]);
  });
  it('grades the breath bar', () => {
    expect(breathState(DIVE.maxBreath)).toEqual({ frac: 1, level: 'ok' });
    expect(breathState(DIVE.maxBreath * 0.3).level).toBe('low');
    expect(breathState(2).level).toBe('critical');
    expect(breathState(-5).frac).toBe(0);
    expect(breathState(999).frac).toBe(1);
  });
});

import { ANIMALS, ANIMAL_IDS, ISLANDS, animalsNear, islandHomes, spottableAnimals } from '@ahoy/shared';
import { ANIMAL_HABITAT, newAnimals, parseAnimals } from './dive';
import { objectiveLabel } from './campaign';

describe('island animal log helpers', () => {
  it('reads saved animals, dropping junk, and ignores sea-life ids', () => {
    expect(parseAnimals(null)).toEqual([]);
    expect(parseAnimals('{}')).toEqual([]);
    expect(parseAnimals('nope')).toEqual([]);
    expect(parseAnimals('["oathbreaker","dragon","wolf","turtle","goat"]')).toEqual(['wolf', 'oathbreaker']);
  });
  it('finds only the animals that are new, once, in a stable order', () => {
    expect(newAnimals(new Set(['oathbreaker'] as const), ['oathbreaker', 'wolf', 'wolf'])).toEqual(['wolf']);
    expect(newAnimals(new Set(ANIMAL_IDS), ANIMAL_IDS)).toEqual([]);
  });
  it('round-trips through storage text: what is discovered is what is read back', () => {
    const known = new Set<string>();
    const wolf = ISLANDS.flatMap(i => islandHomes(i)).find(h => h.species === 'wolf')!;
    const a = animalsNear(wolf.x, wolf.z, 0, 70).find(x => x.state !== 'fly')!;
    const seen = spottableAnimals(a.x, a.z, 0);
    expect(seen).toContain(a.species);
    for (const id of newAnimals(new Set(), seen)) known.add(id);
    const saved = JSON.stringify([...known]);
    expect(new Set(parseAnimals(saved))).toEqual(known);
    expect(newAnimals(new Set(parseAnimals(saved)), seen)).toEqual([]);
  });
  it('has a place hint for every habitat any animal lives in', () => {
    for (const id of ANIMAL_IDS) expect(ANIMAL_HABITAT[ANIMALS[id].habitat], id).toBeTruthy();
    expect(Object.keys(ANIMAL_HABITAT).sort()).toEqual(['forest', 'wilds']);
  });
});

describe('campaign tracker', () => {
  it('shows spot objectives with live progress like observe', () => {
    expect(objectiveLabel({ kind: 'spot', n: 3, text: 'Find three kinds of island animals ({n})' }, 1, 3)).toBe('Find three kinds of island animals (1 / 3)');
    expect(objectiveLabel({ kind: 'observe', n: 4, text: 'Watch ({n} kinds)' }, 2, 4)).toBe('Watch (2 / 4 kinds)');
  });
});

