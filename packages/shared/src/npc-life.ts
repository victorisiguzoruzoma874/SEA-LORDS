// A working day for the named NPCs who keep a fixed post (the castaways).
// Their posts never move (range checks on the server rely on them), so their day shows in what they do there:
// each has a trade, a start and a finish that differ by a few minutes from everyone else's, a lunch break, a quieter
// evening and a rest overnight. Pure: same answer on every client for the same clock.
import { hourOf } from './island-life.js';
import type { AtmosphereState } from './atmosphere.js';

export type NpcTrade = 'merchant' | 'castaway';
export type NpcDoing = 'work' | 'trade' | 'repair' | 'fishing' | 'attack' | 'wave' | 'idle';
export interface NpcDay {
  doing: NpcDoing;
  /** What they are up to, in words (tooltips, journal). */
  what: string;
  /** Off shift: lunch, evening or asleep, standing quietly at the post. */
  resting: boolean;
  /** Carries a lantern (dark hours). */
  lamp: boolean;
}

const frac = (s: string, salt: number): number => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

interface Shift { from: number; to: number; doing: NpcDoing; what: string }
const SHIFTS: Record<NpcTrade, Shift[]> = {
  merchant: [{ from: 8, to: 12, doing: 'trade', what: 'keeping the stand' }, { from: 13, to: 18, doing: 'trade', what: 'keeping the stand' }],
  castaway: [{ from: 5, to: 9, doing: 'fishing', what: 'fishing the shallows' }, { from: 9.5, to: 12, doing: 'work', what: 'foraging the scrub' }, { from: 15.5, to: 19, doing: 'fishing', what: 'fishing for supper' }],
};

/** What this NPC is doing at the clock's hour. `id` staggers shifts by up to ±25 minutes so nobody starts in step. */
export function npcDay(id: string, trade: NpcTrade, a: AtmosphereState): NpcDay {
  const h = hourOf(a);
  const lamp = a.daylight < 0.4;
  const idle = (what: string): NpcDay => ({ doing: 'idle', what, resting: true, lamp });
  const shift = (frac(id, 1) - 0.5) * 0.8;
  const t = h - shift;
  if (a.storm > 0.5 || a.rain > 0.8) return idle('sheltering from the weather');
  if (t >= 21.5 || t < 4.5) return idle('resting for the night');
  if (t >= 12 && t < 13) return idle('having lunch');
  const s = SHIFTS[trade].find(x => t >= x.from && t < x.to);
  if (s) return { doing: s.doing, what: s.what, resting: false, lamp };
  return idle(t < 12 ? 'getting ready for the day' : 'winding down for the evening');
}

// ───────── Ship crews ─────────

export type CrewDuty = 'helm' | 'cannons' | 'repair' | 'bail' | 'fishing' | 'idle';
/**
 * What a hand of a generated crew (smugglers, merchant traders) does at the clock's hour: one at the helm round the
 * clock, the rest rotating through the ship's chores every two hours by day (guns, patching, fishing, a breather),
 * all hands to the pumps in a storm, a meal at noon and a quiet watch overnight. Pure; visual only.
 */
export function crewDuty(kind: 'smuggler' | 'merchant', index: number, a: AtmosphereState): CrewDuty {
  const h = hourOf(a);
  if (kind === 'smuggler') {
    if (index === 0) return 'helm';
    if (a.storm > 0.5) return 'bail';
    if (h >= 21.5 || h < 4.5) return index === 1 ? 'helm' : 'idle';
    if (h >= 12 && h < 13) return 'idle';
    const chores: CrewDuty[] = ['cannons', 'repair', 'fishing', 'idle'];
    return chores[(index + Math.floor(h / 2)) % chores.length];
  }
  if (h >= 21.5 || h < 5 || (h >= 12 && h < 13) || a.storm > 0.5) return 'idle';
  return index === 1 ? (Math.floor(h / 2) % 2 ? 'idle' : 'repair') : 'repair';
}
