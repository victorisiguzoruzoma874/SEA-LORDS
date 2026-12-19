// AHOY island animals. Pure and deterministic, like sea life in islands.ts: every animal's home is derived from the island
// layout and its position at time `t` from a lazy loop around that home, so the server (which counts which animals a walker
// has spotted) and the client (which draws them) always agree.
//
// Land: wolves den in the forest; Varkhen the Oathbreaker keeps the summit of Rumour Rock.

import { ISLANDS, groundY, hash, islandRel, shoreRadius, type IslandDef } from './islands.js';
import { islandLayout, pushOutOfStructures } from './settlements.js';
import type { AtmosphereState } from './atmosphere.js';

export type AnimalId = 'wolf' | 'oathbreaker';

export interface AnimalSpecies {
  id: AnimalId;
  name: string;
  /** Shown in the field guide. */
  blurb: string;
  color: string;
  /** Where it lives. */
  habitat: 'forest' | 'wilds';
  /** Not an animal: one of the folk that are not human (Varkhen). It keeps to one island only. */
  creature?: boolean;
  /** Flies (its height above the ground is well above 1 m). */
  flies: boolean;
  /** Typical wander speed (m/s) and how far from home it roams (m). */
  speed: number;
  roam: number;
}

export const ANIMALS: Record<AnimalId, AnimalSpecies> = {
  wolf: { id: 'wolf', name: 'Grey Wolf', color: '#6f6a5c', habitat: 'forest', flies: false, speed: 1.5, roam: 20, blurb: 'Keeps to the deep wood by day. At dusk the pack comes down to hunt.' },
  // Folk that are not human. Each kind keeps to its own island (CREATURE_ISLANDS below).
  oathbreaker: { id: 'oathbreaker', name: 'Varkhen the Oathbreaker', color: '#2a2630', habitat: 'wilds', creature: true, flies: false, speed: 0.3, roam: 5, blurb: 'Obsidian armour and a broken vow. He keeps the summit and listens for the key.' },
};

/** Which creatures live where (see islandHomes). */
export const CREATURE_ISLANDS: Record<string, readonly AnimalId[]> = {
  rumour_rock: ['oathbreaker'],
};

/** The species a walker can still meet (the field guide lists these). */
export const ANIMAL_IDS = Object.keys(ANIMALS) as AnimalId[];

/** The fixed home of one animal. */
export interface AnimalHome { id: string; species: AnimalId; islandId: string; x: number; z: number; radius: number; speed: number; phase: number }

export interface Animal {
  id: string;
  species: AnimalId;
  islandId: string;
  x: number;
  /** Height above the sea (m): ground height for walkers, well above it for flyers. */
  y: number;
  z: number;
  heading: number;
  /** What it is doing right now (for the client's animation). */
  state: 'idle' | 'walk' | 'fly';
  /** Asleep (roosting, curled up, burrowed): it stays put. Only set when an atmosphere is given. */
  asleep?: boolean;
  /** Sheltering from rain or a storm. Only set when an atmosphere is given. */
  sheltering?: boolean;
  /** Not out at all (gulls leave the island at night and in storms). Filtered out by animalsNear. */
  hidden?: boolean;
}

/** Whether a species is awake, sheltering, or away for the given sky. */
export function animalMood(species: AnimalId, a: AtmosphereState): { awake: boolean; shelter: boolean; present: boolean } {
  const wet = a.rain > 0.45 || a.storm > 0.3;
  let awake = true, present = true;
  switch (species) {
    case 'wolf': awake = a.daylight < 0.62; break; // hunts from dusk to dawn, lies up through the bright hours
    case 'oathbreaker': awake = true; break; // he does not sleep
  }
  return { awake, shelter: wet && present, present };
}

const TAU = Math.PI * 2;
const homesCache = new Map<string, AnimalHome[]>();

function polar(def: IslandDef, angle: number, rel: number): { x: number; z: number } {
  const r = shoreRadius(def, angle) * rel;
  return { x: def.x + Math.cos(angle) * r, z: def.z + Math.sin(angle) * r };
}

/** All animal homes on one island (cached). */
export function islandHomes(def: IslandDef): AnimalHome[] {
  const hit = homesCache.get(def.id);
  if (hit) return hit;
  const lay = islandLayout(def);
  const landing = lay.settlements[0]!;
  const out: AnimalHome[] = [];
  let n = 0;
  const put = (species: AnimalId, x: number, z: number, roam = ANIMALS[species].roam) => {
    const sp = ANIMALS[species];
    const h = hash(n, 7, def.seed);
    out.push({ id: `${def.id}.${species}${n++}`, species, islandId: def.id, x, z, radius: Math.min(roam, sp.roam) * (0.6 + 0.4 * h), speed: sp.speed * (0.7 + 0.6 * hash(n, 8, def.seed)), phase: hash(n, 9, def.seed) * TAU });
  };
  // Inland trees only, so a roaming animal never wanders off the beach into the sea.
  const trees = lay.trees.filter(t => t.y > 2.5).length >= 8 ? lay.trees.filter(t => t.y > 2.5) : lay.trees;
  // Open ground only: the wolves are large.
  const open = (x: number, z: number, r: number) => groundY(x, z) >= 1.2 && !pushOutOfStructures(x, z, r).blocked;
  if (trees.length) {
    // Homes a few metres clear of a trunk, on open ground.
    const glade = (k: number, salt: number, off: number): { x: number; z: number } | null => {
      for (let j = 0; j < 8; j++) {
        const t = trees[Math.floor(hash(k * 8 + j, salt, def.seed) * trees.length)], a = hash(k * 8 + j, salt + 1, def.seed) * TAU;
        const p = { x: t.x + Math.cos(a) * off, z: t.z + Math.sin(a) * off };
        if (open(p.x, p.z, 1.2)) return p;
      }
      return null;
    };
    // The wolves den far from the landing.
    let den: { x: number; z: number } | null = null, far = 0;
    for (let i = 0; i < 10; i++) { const p = glade(i, 191, 4); if (!p) continue; const d = Math.hypot(p.x - landing.x, p.z - landing.z); if (d > far) { far = d; den = p; } }
    if (den) for (let j = 0; j < 3; j++) {
      const a = (j / 3) * TAU + hash(j, 193, def.seed), q = { x: den.x + Math.cos(a) * 3, z: den.z + Math.sin(a) * 3 };
      if (open(q.x, q.z, 0.8)) put('wolf', q.x, q.z);
    }
  }
  // Varkhen's site is open ground well clear of the settlements,
  // inside a band of the island (rel = share of the shoreline radius) and of heights.
  const site = (salt: number, rel0: number, rel1: number, g0: number, g1: number): { x: number; z: number } | null => {
    for (const relax of [1, 0.5, 0]) for (let k = 0; k < 240; k++) {
      const p = polar(def, hash(k, salt, def.seed) * TAU, rel0 + (rel1 - rel0) * hash(k, salt + 1, def.seed));
      const g = groundY(p.x, p.z);
      if (g < g0 || g > g1 || !open(p.x, p.z, 2)) continue;
      if (lay.settlements.some(st => Math.hypot(st.x - p.x, st.z - p.z) < st.radius + 30 * relax)) continue;
      return p;
    }
    return null;
  };
  const mine = CREATURE_ISLANDS[def.id] ?? [];
  if (mine.includes('oathbreaker')) { const c = site(251, 0.05, 0.4, def.peak * 0.5, def.peak * 1.3) ?? site(251, 0.2, 0.7, 3, def.peak * 1.3); if (c) put('oathbreaker', c.x, c.z); }
  homesCache.set(def.id, out);
  return out;
}

/** Where one animal is at time `t` (seconds). */
export function animalAt(home: AnimalHome, t: number, atmo?: AtmosphereState): Animal {
  if (atmo) {
    const mood = animalMood(home.species, atmo);
    const sp0 = ANIMALS[home.species];
    if (!mood.present) { const a = animalAt(home, t); return { ...a, hidden: true }; }
    if (!mood.awake || mood.shelter) {
      // Asleep at home, or tucked in out of the weather: stands still.
      const at = { x: home.x, z: home.z };
      let x = at.x, z = at.z;
      if (groundY(x, z) < 0.35 || pushOutOfStructures(x, z, 0.4).blocked) { const q = pushOutOfStructures(home.x, home.z, 0.6); x = q.x; z = q.z; }
      return { id: home.id, species: home.species, islandId: home.islandId, x, y: groundY(x, z), z, heading: home.phase, state: 'idle', asleep: !mood.awake, sheltering: mood.shelter };
    }
  }
  const sp = ANIMALS[home.species];
  const def = ISLANDS.find(i => i.id === home.islandId)!;
  const a = home.phase + t * (home.speed / Math.max(2, home.radius));
  // Walkers: a lazy figure-eight, stopping now and then (idle ~ a third of the time).
  const cycle = 18 + 10 * hash(1, 3, def.seed + Math.floor(home.phase * 100));
  const tt = ((t + home.phase * 7) % cycle) / cycle;
  const idle = tt < 0.33;
  const k = idle ? Math.floor((t + home.phase * 7) / cycle) * 0.9 : a;
  let x = home.x + Math.cos(k) * home.radius * 0.8, z = home.z + Math.sin(k * 1.3) * home.radius * 0.6;
  // Never in the water, never on a building or tree: fall back to the home point.
  const clear = (px: number, pz: number) => groundY(px, pz) >= 0.35 && !pushOutOfStructures(px, pz, 0.4).blocked;
  if (!clear(x, z)) {
    // Stay near home instead; if even that is hemmed in (a tree, a wall), step out of it.
    x = home.x; z = home.z;
    if (!clear(x, z)) { const q = pushOutOfStructures(x, z, 0.6); x = q.x; z = q.z; }
  }
  const vx = -Math.sin(k) * home.radius * 0.8, vz = Math.cos(k * 1.3) * 1.3 * home.radius * 0.6;
  return { id: home.id, species: home.species, islandId: home.islandId, x, y: groundY(x, z), z, heading: Math.atan2(vx, vz), state: idle ? 'idle' : 'walk' };
}

/** Animals within `radius` metres of (x, z) at time `t` (seconds). */
export function animalsNear(x: number, z: number, t: number, radius = 80, atmo?: AtmosphereState): Animal[] {
  const out: Animal[] = [];
  for (const def of ISLANDS) {
    if (islandRel(def, x, z) > 2.8) continue;
    for (const home of islandHomes(def)) {
      if (Math.abs(home.x - x) > radius + home.radius * 2 + 40 || Math.abs(home.z - z) > radius + home.radius * 2 + 40) continue;
      const a = animalAt(home, t, atmo);
      if (!a.hidden && Math.hypot(a.x - x, a.z - z) <= radius) out.push(a);
    }
  }
  return out;
}

/** How close a walker must be to count an animal as spotted (m), flat distance. */
export const SPOT_RANGE = 14;

/** Species a walker at (x, z) can currently see within SPOT_RANGE. */
export function spottableAnimals(x: number, z: number, t: number, atmo?: AtmosphereState): AnimalId[] {
  const seen = new Set<AnimalId>();
  for (const a of animalsNear(x, z, t, SPOT_RANGE, atmo)) seen.add(a.species);
  return [...seen];
}
