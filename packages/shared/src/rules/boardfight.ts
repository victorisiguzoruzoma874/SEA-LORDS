/** SHIP-TO-SHIP BOARDING FIGHT: the pure rules (no I/O, deterministic), shared by the server (world/boardfight.ts) and every client.
 *
 * Naval combat wears an enemy NPC ship down. Its hull bar has two sections (`hullSections`): the big MAIN section (75 %), and
 * the BOARDING section (the last 25 %). When cannon fire takes the hull into the boarding section the ship is NOT sunk: the
 * server pins both hulls and runs this encounter (docs/BOARDING-COMBAT.md has the full flow):
 *
 *   approach   your ship glides alongside (seizeGlide), hulls a few metres apart
 *   leap       you jump from your rail onto the enemy deck, then the normal third-person deck controls take over
 *   fight      5..10 defenders (by ship strength) come up from the hatches in waves; you fight them on the deck
 *   boss_intro every defender is down: the captain bursts out of the stern cabin (short entrance, he cannot be hurt yet)
 *   boss       the captain: bigger, tougher, harder-hitting, a longer attack pattern
 *   victory    "Captain down!" the prize is yours   -> return (you leap back) -> done (the capture is paid out)
 *
 *   down       you died on the enemy deck: death animation
 *   raid       the surviving defenders leap across onto your ship
 *   slaughter  they cut down your guards (the friendly crew that stayed behind) ... -> lost: game over, back to the lobby
 *
 * While you fight, your guards defend your own ship: a counter-boarding party may cross to it (once, mid-fight, on the bigger
 * ships); `guardsSim` resolves that duel deterministically, so the server and every client agree without per-figure traffic.
 * Only the phases `fight` and `boss` depend on player action; all other phases are timed. */
import { SHIP_CLASSES } from '../balance.js';
import { SHIP_CLASS_ORDER, type ShipClassId, type Vec2 } from '../types.js';

export const BOARD = {
  /** The boarding section of the hull bar: the last share of the ship's maximum hull. Cannon fire never takes an NPC hull below it. */
  thresholdFrac: 0.25,
  /** Your hit points on the enemy deck (separate from swimming hp), and how much the combat system's per-hit damage is multiplied by there. */
  playerHp: 200,
  playerDamageMult: 3,
  /** Share of max hp restored when a wave is cleared (a breather, never a full heal). */
  waveHeal: 0.25,
  /** Timed phases (s). */
  leapSec: 1.4,
  introSec: 3,
  victorySec: 3.4,
  returnSec: 1.6,
  downSec: 2.2,
  raidSec: 2.8,
  slaughterSec: 3.6,
  /** Defenders: never more than this many alive at once, a new wave comes this long after the last one thinned out. */
  maxAlive: 4,
  waveGapSec: 1.4,
  /** Hulls end up this far apart (m of open water between the two rails). */
  railGap: 2.2,
  /** A fight that drags on this long is called off (nobody is ever stuck), and a player gone this long ends it. */
  maxFightSec: 900,
  disconnectGraceSec: 25,
  /** Your guards and a counter-boarding raider: hit points and damage per second in the duel on your deck. */
  guardHp: 40, guardDps: 7,
  raiderHp: 45, raiderDps: 5,
} as const;

export type BoardPhase = 'approach' | 'leap' | 'fight' | 'boss_intro' | 'boss' | 'victory' | 'return' | 'down' | 'raid' | 'slaughter' | 'lost' | 'done';

/** Phases in which the player is free on the enemy deck and the combat system is live. */
export const isLivePhase = (p: BoardPhase): boolean => p === 'fight' || p === 'boss_intro' || p === 'boss';
/** Phases that are over once they end: nothing may spawn, attack or be hurt in them. */
export const isEndedPhase = (p: BoardPhase): boolean => p === 'victory' || p === 'return' || p === 'down' || p === 'raid' || p === 'slaughter' || p === 'lost' || p === 'done';

// ───────── The hull bar ─────────

export interface HullSections {
  /** 0..1 fill of each section. The bar is drawn left-aligned and drains from the right: the small BOARDING section is the left end (the
   *  last stretch of hull), the big MAIN section is the rest. So the main section empties first, and what is left is the boarding section. */
  main: number; boarding: number;
  /** Where the divider sits on the bar (0..1 from the left): the boarding section's width, `thresholdFrac`. */
  split: number;
  /** True once only the boarding section is left. */
  inBoarding: boolean;
}

/** Split a hull fraction (0..1) into its two sections. */
export function hullSections(frac: number): HullSections {
  const f = Number.isFinite(frac) ? Math.max(0, Math.min(1, frac)) : 0, t = BOARD.thresholdFrac;
  return { main: Math.max(0, Math.min(1, (f - t) / (1 - t))), boarding: Math.max(0, Math.min(1, f / t)), split: t, inBoarding: f <= t + 1e-9 };
}

/** The hull value an NPC ship is held at while it is being boarded (ship.maxHull * thresholdFrac). */
export const boardingHull = (maxHull: number): number => maxHull * BOARD.thresholdFrac;

// ───────── Strength: how many defenders and how tough ─────────

export const boardStrength = (c: ShipClassId): number => Math.max(0, SHIP_CLASS_ORDER.indexOf(c));
/** Regular defenders per class: 5..10. */
const PARTY: readonly number[] = [5, 6, 8, 9, 10];
export const boardPartySize = (c: ShipClassId): number => PARTY[boardStrength(c)] ?? 5;

export interface BoardScale { hp: number; dmg: number }
/** Multipliers on the regular defenders' hp and damage: a skiff's crew is soft, a sovereign's about normal strength (tuned easy: you start at 200 hp). */
export function boardScale(c: ShipClassId): BoardScale { const s = boardStrength(c); return { hp: 0.55 + 0.12 * s, dmg: 0.65 + 0.06 * s }; }
/** The captain: much more hp, a bit more bite than the crew. */
export function bossScale(c: ShipClassId): BoardScale { const s = boardStrength(c); return { hp: 0.5 + 0.15 * s, dmg: 0.7 + 0.05 * s }; }

export type DefenderKind = 'boarder' | 'boarder_stabber' | 'boarder_brute';
/** Which kind each defender is, in spawn order: mostly cutlass sailors, with fast stabbers through the middle and, on the bigger ships,
 *  brutes at the back (so the toughest come last). Deterministic: the same ship class always fields the same crew. */
export function defenderKinds(c: ShipClassId): DefenderKind[] {
  const n = boardPartySize(c), s = boardStrength(c);
  const brutes = s >= 4 ? 2 : s >= 3 ? 1 : 0, stabbers = 1 + Math.floor(s / 2);
  const out: DefenderKind[] = Array.from({ length: n }, () => 'boarder' as DefenderKind);
  for (let i = 0; i < brutes; i++) out[n - 1 - i] = 'boarder_brute';
  let placed = 0;
  for (let i = 1; i < n - brutes && placed < stabbers; i += 2) { out[i] = 'boarder_stabber'; placed++; }
  return out;
}

/** Waves of at most three: 8 defenders -> [3, 3, 2]. */
export function wavePlan(total: number): number[] {
  const out: number[] = [];
  let left = Math.max(0, Math.floor(total));
  const size = Math.min(3, BOARD.maxAlive);
  while (left > 0) { const k = Math.min(size, left); out.push(k); left -= k; }
  return out;
}

// ───────── Geometry (ship-local: +X port, +Z bow) ─────────

/** Gap-aware berth distance between two parallel hulls' centre lines (m). Replaces seize's collision circles: the rails must be a leap apart. */
export function boardBerthDistance(home: ShipClassId, target: ShipClassId): number {
  return (SHIP_CLASSES[home].beam + SHIP_CLASSES[target].beam) / 2 * 0.9 + BOARD.railGap;
}

/** Where you land on the enemy deck: just inside the rail on the side your ship lies, amidships. `side` is the berth side (+1 = target's port). */
export function boardLanding(target: ShipClassId, side: 1 | -1): Vec2 {
  const c = SHIP_CLASSES[target];
  return { x: side * (c.beam / 2 * 0.62), z: -c.length * 0.04 };
}

/** Where the home ship's rail is when you jump (ship-local on the HOME ship), amidships on the side facing the prize. */
export function boardTakeoff(home: ShipClassId, side: 1 | -1): Vec2 {
  const c = SHIP_CLASSES[home];
  return { x: -side * (c.beam / 2 * 0.72), z: -c.length * 0.04 };
}

/** The deck hatches the defenders come up from (ship-local on the target), spread over the middle of the deck. */
export function boardHatches(target: ShipClassId): Vec2[] {
  const c = SHIP_CLASSES[target];
  return [{ x: 0, z: c.length * 0.1 }, { x: 0, z: -c.length * 0.16 }, { x: c.beam * 0.12, z: -c.length * 0.02 }];
}

/** The captain's cabin door at the stern castle: where he steps out. */
export function bossDoor(target: ShipClassId): Vec2 { return { x: 0, z: -SHIP_CLASSES[target].length * 0.38 }; }

/** Ship-local -> world (heading h: forward is (sin h, cos h), local +x is (cos h, -sin h)). */
export function localToWorld(ship: Vec2 & { heading: number }, p: Vec2): Vec2 {
  const s = Math.sin(ship.heading), c = Math.cos(ship.heading);
  return { x: ship.x + p.x * c + p.z * s, z: ship.z - p.x * s + p.z * c };
}
/** World -> ship-local. */
export function worldToLocal(ship: Vec2 & { heading: number }, p: Vec2): Vec2 {
  const s = Math.sin(ship.heading), c = Math.cos(ship.heading), dx = p.x - ship.x, dz = p.z - ship.z;
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

// ───────── The guards of your own ship ─────────

/** How many friendly defenders stay behind: your hired and human crew (2..5): the ship is never empty. */
export const guardCount = (npcCrew: number, humanCrewLeft: number): number => Math.max(2, Math.min(5, Math.floor(npcCrew) + Math.floor(humanCrewLeft)));
/** The counter-boarding party that crosses to your ship mid-fight (once): none on the small ships. */
export const raidPartySize = (c: ShipClassId): number => [0, 1, 2, 2, 3][boardStrength(c)] ?? 0;

export interface GuardsSim { guards: number; raiders: number; /** Seconds until the duel is over (the survivors are those left). */ endsIn: number; }
/** The duel between your guards and a counter-boarding party at `sec` seconds after it started: pure, so the server and clients agree. */
export function guardsSim(guards0: number, raiders0: number, sec: number): GuardsSim {
  let g = Math.max(0, Math.floor(guards0)), r = Math.max(0, Math.floor(raiders0));
  let gHp = BOARD.guardHp, rHp = BOARD.raiderHp, t = 0;
  const dt = 0.1, steps = Math.max(0, Math.floor(sec / dt));
  for (let i = 0; i < steps && g > 0 && r > 0; i++) {
    // Everyone alive fights the front man of the other side, at most three at a time.
    rHp -= Math.min(g, 3) * BOARD.guardDps * dt;
    gHp -= Math.min(r, 3) * BOARD.raiderDps * dt;
    if (rHp <= 0) { r--; rHp = BOARD.raiderHp; }
    if (gHp <= 0) { g--; gHp = BOARD.guardHp; }
    t += dt;
  }
  // How long until it ends (re-run to the end).
  let gg = g, rr = r, gh = gHp, rh = rHp, e = t;
  for (let i = 0; i < 6000 && gg > 0 && rr > 0; i++) {
    rh -= Math.min(gg, 3) * BOARD.guardDps * dt; gh -= Math.min(rr, 3) * BOARD.raiderDps * dt;
    if (rh <= 0) { rr--; rh = BOARD.raiderHp; } if (gh <= 0) { gg--; gh = BOARD.guardHp; }
    e += dt;
  }
  return { guards: g, raiders: r, endsIn: Math.max(0, e - t) };
}
/** Total duel length (s) and its winner: true = your guards hold the ship. */
export function guardsDuel(guards: number, raiders: number): { sec: number; guardsWin: boolean; guardsLeft: number } {
  const end = guardsSim(guards, raiders, 1e6 / 10);
  return { sec: guardsSim(guards, raiders, 0).endsIn, guardsWin: end.guards > 0, guardsLeft: end.guards };
}

// ───────── What the clients are told ─────────

/** ShipPublic.boardFight (on the TARGET ship while the encounter runs). Every client draws the same choreography from it. */
export interface BoardFightPublic {
  phase: BoardPhase;
  /** Seconds since this phase began (server clock at snapshot time). */
  phaseSec: number;
  /** Length of the approach phase (s): the home ship gliding alongside. */
  approachSec: number;
  /** 0..1 choreography seed. */
  seed: number;
  byPlayerId: string;
  homeShipId: string;
  /** Berth side: +1 = your ship lies on the target's port (+x) side. */
  side: 1 | -1;
  /** Regular defenders: waves done / total waves, how many are still to be beaten (alive + not yet spawned), and the party size. */
  wave: number; waves: number; left: number; total: number;
  /** The captain, once he has been introduced. */
  boss?: { hp: number; maxHp: number };
  /** Friendly guards alive on the home ship, at most, and the counter-boarding raiders now crossing (0 = none). */
  guards: number; guardsMax: number; raiders: number;
  /** Seconds the raid duel has been running (for the choreography), when `raiders` > 0. */
  raidSec?: number;
  /** Appearance of the boarder (packed look). */
  look: number;
}

/** YouState.fight: you are on an enemy deck. Position is ship-local on `shipId` (the target), like YouDeck. */
export interface YouFight {
  shipId: string;
  phase: BoardPhase;
  pos: [number, number, number];
  /** Bumped when the server rejected a move: snap back to `pos`. */
  corr: number;
  hp: number; maxHp: number;
  wave: number; waves: number; left: number;
  boss?: { hp: number; maxHp: number };
}
