// Fishing rules (pure; the server rolls and applies, the client only reads spots). Numbers live in config.ts.
import { ISLANDS } from '../islands.js';
import { islandLayout } from '../settlements.js';
import { VOYAGE } from './config.js';
import { VOYAGE_BAIT as BAIT, VOYAGE_ROD as ROD } from './ids.js';

export interface FishingSpot { id: string; islandId: string; x: number; z: number }

let memo: FishingSpot[] | null = null;
/** One spot at the head of every landing's pier. Same on client and server (the layout is deterministic). */
export function fishingSpots(): FishingSpot[] {
  if (memo) return memo;
  const out: FishingSpot[] = [];
  for (const def of ISLANDS) for (const s of islandLayout(def).settlements) for (const b of s.buildings) {
    if (b.kind !== 'dock') continue;
    const p = { x: b.x - Math.sin(b.yaw) * (b.d / 2 - 1), z: b.z - Math.cos(b.yaw) * (b.d / 2 - 1) };
    out.push({ id: `fishspot_${b.id}`, islandId: def.id, x: p.x, z: p.z });
  }
  return (memo = out);
}
export const spotById = (id: string): FishingSpot | undefined => fishingSpots().find(s => s.id === id);

export type CastCheck = { ok: true } | { ok: false; reason: string };
/** Can this player cast right now? The reasons are in-world and name where to get the missing thing. */
export function castCheck(items: Record<string, number>): CastCheck {
  if ((items[ROD] ?? 0) < 1) return { ok: false, reason: 'You need a fishing rod. Merchants sell them.' };
  if ((items[BAIT] ?? 0) < 1) return { ok: false, reason: 'No bait on the hook. Merchants sell it.' };
  return { ok: true };
}

/** One cast: the caught fish id, or null for no bite. `rng` is 0..1. */
export function rollCatch(rng: () => number): string | null {
  const f = VOYAGE.fishing;
  const total = f.nothingWeight + f.fish.reduce((a, x) => a + x.weight, 0);
  let r = rng() * total;
  for (const x of f.fish) { r -= x.weight; if (r < 0) return x.id; }
  return null;
}
