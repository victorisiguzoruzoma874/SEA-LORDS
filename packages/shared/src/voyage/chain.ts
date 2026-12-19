// The four faction steps of the chart-fragment chain, in play order. Every champion has their OWN defeat line.
import type { FactionId } from '../types.js';
import { ISLANDS, groundY } from '../islands.js';
import { landingOf, pushOutOfStructures } from '../settlements.js';
import { VOYAGE_ITEM as I, VOYAGE_QUEST as Q } from './ids.js';

export interface ChainStep {
  faction: FactionId;
  quest: string;
  questName: string;
  summary: string;
  island: string;
  islandName: string;
  fragment: string;
  gear: string;
  champion: { id: string; name: string; title: string; defeatLine: string; /** start angle (rad) of the post search around the island */ angle: number };
}

// Order matters: the Stormcaller's sail (step 1) is what lets you reach Lone Palm's Admiral (step 4), and the Reaver's
// charm (step 2) is what lets you dive at Sleeper's Isle, the final destination.
export const VOYAGE_CHAIN: readonly ChainStep[] = [
  { faction: 'stormcallers', quest: Q.storm, questName: 'Rumour: The Stormcaller of Rumour Rock', island: 'rumour_rock', islandName: 'Rumour Rock',
    summary: 'The first chart fragment points at Rumour Rock, where the Stormcaller keeps the weather.',
    fragment: I.fragStorm, gear: I.gearStorm,
    champion: { id: 'champ_storm', name: 'The Stormcaller', title: 'Stormcaller', angle: 5.4,
      defeatLine: 'The sky answered you, it seems. Take the sail. Let the storm walls learn your name.' } },
  { faction: 'tide_reavers', quest: Q.tide, questName: 'Rumour: The Reaver of Crescent Bay', island: 'crescent_bay', islandName: 'Crescent Bay',
    summary: 'A second chart fragment points at Crescent Bay, where Captain Rook Harrowgate holds the shallows.',
    fragment: I.fragTide, gear: I.gearTide,
    champion: { id: 'champ_tide', name: 'Captain Rook Harrowgate', title: 'Tide Reaver', angle: 2.4,
      defeatLine: 'Hah! The bay always collects its due. Take the charm off my belt, and tell the Gullet Rook sends his salt.' } },
  { faction: 'saltborn', quest: Q.salt, questName: 'Rumour: Wren of the Salt', island: 'saltborn_cay', islandName: 'Saltborn Cay',
    summary: 'The third fragment points back at Saltborn Cay, where Wren of the Salt waits above the shore.',
    fragment: I.fragSalt, gear: I.gearSalt,
    champion: { id: 'champ_saltborn', name: 'Wren of the Salt', title: 'Saltborn', angle: 4.0,
      defeatLine: 'You walk like someone who reads the tide. Keep my lantern lit; it shows what the salt hides.' } },
  { faction: 'ember_fleet', quest: Q.ember, questName: 'Rumour: The Admiral of Lone Palm', island: 'lone_palm', islandName: 'Lone Palm',
    summary: 'The last chart fragment points at Lone Palm, ringed by a storm wall. Admiral Ceda Vance has planted her guns there.',
    fragment: I.fragEmber, gear: I.gearEmber,
    champion: { id: 'champ_ember', name: 'Admiral Ceda Vance', title: 'Ember Fleet', angle: 0.6,
      defeatLine: 'A fair fight, Captain, and I do not say that twice. Powder is cheaper than pride. Take my breaching charge and mind the recoil.' } },
];

export const CHAMPION_IDS: readonly string[] = VOYAGE_CHAIN.map(s => s.champion.id);
export const stepByChampion = (id: string): ChainStep | undefined => VOYAGE_CHAIN.find(s => s.champion.id === id);
export const FRAGMENTS: readonly string[] = VOYAGE_CHAIN.map(s => s.fragment);

const standable = (x: number, z: number): boolean => groundY(x, z) >= 1.2 && !pushOutOfStructures(x, z, 1.2).blocked;

const spotMemo = new Map<string, { x: number; z: number }>();
/** Deterministic dry post for a champion: spiral out from `angle` on the island, well away from the landing. */
export function championSpot(step: ChainStep): { x: number; z: number } {
  const hit = spotMemo.get(step.champion.id);
  if (hit) return hit;
  const def = ISLANDS.find(i => i.id === step.island)!;
  const vil = landingOf(def.id);
  let found: { x: number; z: number } | null = null;
  for (let ring = 0; ring < 14 && !found; ring++) {
    const r = def.radius * (0.3 + ring * 0.035);
    for (let k = 0; k < 24 && !found; k++) {
      const a = step.champion.angle + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.26;
      const x = def.x + Math.cos(a) * r, z = def.z + Math.sin(a) * r;
      if (!standable(x, z)) continue;
      if (vil && Math.hypot(x - vil.x, z - vil.z) < vil.radius + 12) continue;
      found = { x, z };
    }
  }
  const out = found ?? { x: def.x, z: def.z };
  spotMemo.set(step.champion.id, out);
  return out;
}
