// SHIP-TO-SHIP BOARDING FIGHT: the server side of rules/boardfight.ts (read that first for the flow and the phases).
//
// World.applyHit calls `tryStartBoardFight` when cannon fire takes an NPC hull into its boarding section; from then on this module owns the
// whole encounter and clients only draw ShipPublic.boardFight / YouState.fight. It reuses what already exists:
//   - rules/seize.ts: the glide alongside (seizeGlide / seizeApproachSec) and the prize payout (world/seize.ts `payPrize`);
//   - the CombatSystem: the defenders and the captain are ordinary enemies (archetypes boarder*, ship_captain) on a PINNED deck, so the
//     AI, windups, blocking, parrying, stagger, hit events and the client's EnemyViews all work unchanged. The two hulls do not move, so
//     the deck is simply a patch of standable "ground" in world x/z (`fightStandable`) and you are a combatant at your ship-local spot.
//   - the ship seizeLock: both hulls are frozen, take no damage, run no AI and cannot be boarded by anyone else.
//
// Exactly-once / safety rules (see boardfight.test.ts):
//   - One encounter per target and per home ship (seizeLock is the guard); none can start on a locked or sinking ship.
//   - The record is removed BEFORE any reward or penalty is applied, so a finish can never run twice.
//   - Enemies spawn only in the live phases and are all despawned the moment the encounter leaves them: nothing spawns or attacks after the end.
//   - The captain is spawned only once every regular defender is dead (and not before the waves are all out); `hold` keeps him inert and
//     unhittable through his entrance.
//   - Completion is time- or fight-driven on the server and never waits on a client; the encounter is called off if either hull is lost.
import {
  BOARD, ENEMIES, boardBerthDistance, boardHatches, boardLanding, boardScale, bossDoor, bossScale,
  defenderKinds, guardCount, guardsDuel, inDeckBounds, isLivePhase, localToWorld, prizeOffer, raidPartySize, seizeApproachSec, seizeGlide, wavePlan, worldToLocal, DECK,
  type BoardFightPublic, type BoardPhase, type DefenderKind, type EnemyDef, type ShipClassId, type YouFight,
} from '@ahoy/shared';
import { round } from '../util.js';
import type { CombatantView, EnemySpawn } from '../combat.js';
import type { ServerShip } from './ship.js';
import { payPrize } from './seize.js';
import type { World } from './world.js';

/** What this module needs of the CombatSystem (island-mod wires it; absent in a bare World, where no fight can start). */
export interface FightHost {
  spawn(s: EnemySpawn): void;
  /** Remove every enemy whose id starts with `prefix`, now. */
  despawn(prefix: string): void;
  /** Enemies by id prefix: alive (hp > 0) and dead (corpses not yet cleared). */
  count(prefix: string): { alive: number; dead: number };
  hpOf(id: string): { hp: number; maxHp: number } | null;
  /** Keep an enemy inert and unhittable for `sec` (the captain's entrance). */
  hold(id: string, sec: number): void;
}

interface Pose { x: number; z: number; heading: number }
interface Fight {
  playerId: string; homeShipId: string; targetShipId: string;
  phase: BoardPhase; phaseAt: number; startedAt: number;
  approachSec: number; seed: number; side: 1 | -1; look: number; offer: number;
  from: Pose; berth: Pose; target: Pose;
  /** The player on the enemy deck: ship-local position, hit points, and the deck_pos bookkeeping. */
  pos: { x: number; z: number; yaw: number }; hp: number; posAt: number; corr: number; rejects: number[]; mutedUntil: number;
  kinds: DefenderKind[]; waves: number[]; spawned: number; wave: number; gapAt: number | null; bossSpawned: boolean; bossAlive: boolean;
  /** Friendly guards on the home ship and the counter-boarding party. */
  guardsMax: number; guards: number; raiders: number; raidAt: number | null; raidDone: boolean; raidGuardsLeft: number; raidGuardsWin: boolean; raidSec: number;
  /** Enemies that crossed to your ship after you fell. */
  invaders: number;
  /** Why the encounter ended badly: the player fell, or the ship was overrun while he fought. */
  defeat: 'fell' | 'overrun' | null;
}
interface Book { byTarget: Map<string, Fight>; byPlayer: Map<string, Fight>; host: FightHost | null }
const books = new WeakMap<World, Book>();
function book(world: World): Book {
  let b = books.get(world);
  if (!b) { b = { byTarget: new Map(), byPlayer: new Map(), host: null }; books.set(world, b); }
  return b;
}

/** island-mod calls this once the combat system exists. */
export function setFightHost(world: World, host: FightHost | null): void { book(world).host = host; }

/** True while this player is out on an enemy deck in a boarding fight. */
export function isFighting(world: World, playerId: string): boolean { return books.get(world)?.byPlayer.has(playerId) ?? false; }
export function fightOfTarget(world: World, targetShipId: string): Readonly<Fight> | undefined { return books.get(world)?.byTarget.get(targetShipId); }
export function fightOfPlayer(world: World, playerId: string): Readonly<Fight> | undefined { return books.get(world)?.byPlayer.get(playerId); }

const prefixOf = (targetId: string): string => `bf:${targetId}:`;
const bossIdOf = (targetId: string): string => `${prefixOf(targetId)}boss`;
const sec = (world: World, f: Fight): number => Math.max(0, (world.lastNow - f.phaseAt) / 1000);

function setPhase(world: World, f: Fight, phase: BoardPhase): void {
  f.phase = phase; f.phaseAt = world.lastNow;
  world.emit({ e: 'boardfight_phase', shipId: f.targetShipId, phase, wave: f.wave, waves: f.waves.length });
}

// ───────── Starting ─────────

/** Why this hit cannot start a boarding fight (the ship then behaves as before), or null if it can. */
function blocked(world: World, target: ServerShip, home: ServerShip | undefined, playerId: string | null): string | null {
  const b = book(world);
  if (!b.host) return 'no combat system';
  if (!target.isNpc || target.story) return 'not boardable';
  if (target.sinking || target.seizeLock || b.byTarget.has(target.id)) return 'busy';
  if (!home || home.isNpc || home.sinking || home.seizeLock || home.faction === 'npc') return 'attacker cannot board';
  if (!playerId || !home.crew.some(c => c.playerId === playerId)) return 'no boarder';
  if (world.swimmers.has(playerId) || b.byPlayer.has(playerId)) return 'boarder is busy';
  return null;
}

/**
 * Called by World.applyHit when `target`'s hull has fallen into the boarding section. Returns true if the encounter began (the caller then
 * holds the hull at the threshold instead of letting the ship sink).
 */
export function tryStartBoardFight(world: World, target: ServerShip, homeShipId: string, firedBy: string | null): boolean {
  const home = world.ships.get(homeShipId);
  const playerId = firedBy && home?.crew.some(c => c.playerId === firedBy) ? firedBy : home?.captainId ?? null;
  if (blocked(world, target, home, playerId) !== null || !home || !playerId) return false;
  const b = book(world);
  const dist = Math.hypot(home.x - target.x, home.z - target.z);
  // Which side of the prize your ship lies on, and the berth: hulls side by side a rail's gap apart (not collision circles).
  const sinH = Math.sin(target.heading), cosH = Math.cos(target.heading);
  const side: 1 | -1 = (home.x - target.x) * cosH - (home.z - target.z) * sinH >= 0 ? 1 : -1;
  const d = boardBerthDistance(home.shipClass, target.shipClass);
  const berth: Pose = { x: target.x + side * cosH * d, z: target.z - side * sinH * d, heading: target.heading };
  const kinds = defenderKinds(target.shipClass);
  const humans = home.crew.filter(c => c.playerId !== playerId).length;
  const guards = guardCount(home.npcCrew, humans);
  const land = boardLanding(target.shipClass, side);
  const f: Fight = {
    playerId, homeShipId: home.id, targetShipId: target.id, phase: 'approach', phaseAt: world.lastNow, startedAt: world.lastNow,
    approachSec: round(seizeApproachSec(dist), 3), seed: round(world.rng(), 4), side, look: world.gameplay?.look(playerId) ?? 0, offer: prizeOffer(target.shipClass, world.rng()),
    from: { x: home.x, z: home.z, heading: home.heading }, berth, target: { x: target.x, z: target.z, heading: target.heading },
    pos: { x: land.x, z: land.z, yaw: side > 0 ? -Math.PI / 2 : Math.PI / 2 }, hp: BOARD.playerHp, posAt: world.lastNow, corr: 0, rejects: [], mutedUntil: 0,
    kinds, waves: wavePlan(kinds.length), spawned: 0, wave: 0, gapAt: null, bossSpawned: false, bossAlive: false,
    guardsMax: guards, guards, raiders: 0, raidAt: null, raidDone: false, raidGuardsLeft: guards, raidGuardsWin: true, raidSec: 0, invaders: 0, defeat: null,
  };
  b.byTarget.set(target.id, f); b.byPlayer.set(playerId, f);
  target.seizeLock = target.id; home.seizeLock = target.id;
  for (const s of [home, target]) { s.speed = 0; s.steer = 0; }
  target.sail = 0;
  if (target.npc) target.npc.targetId = null;
  world.emit({ e: 'boardfight_start', playerId, shipId: target.id, homeShipId: home.id });
  return true;
}

// ───────── The tick ─────────

/** Per tick, after motion and separation (next to stepSeizes): pin both ships and advance every encounter. Returns true if a ship left the world. */
export function stepBoardFights(world: World): boolean {
  const b = books.get(world);
  if (!b || b.byTarget.size === 0) return false;
  let retired = false;
  for (const f of [...b.byTarget.values()]) {
    const target = world.ships.get(f.targetShipId), home = world.ships.get(f.homeShipId);
    if (!target || target.sinking || !home || home.sinking || !home.crew.some(c => c.playerId === f.playerId)) { callOff(world, f); continue; }
    // Pin both hulls to their stored poses (the home ship glides in during the approach).
    Object.assign(target, f.target); target.speed = 0; target.sail = 0;
    Object.assign(home, f.phase === 'approach' ? seizeGlide(f.from, f.berth, Math.min(1, sec(world, f) / Math.max(0.1, f.approachSec))) : f.berth); home.speed = 0;
    if ((world.lastNow - f.startedAt) / 1000 > BOARD.maxFightSec) { callOff(world, f); continue; }
    if (advance(world, f, target, home)) retired = true;
  }
  return retired;
}

function advance(world: World, f: Fight, target: ServerShip, home: ServerShip): boolean {
  const host = book(world).host!;
  const t = sec(world, f);
  switch (f.phase) {
    case 'approach': if (t >= f.approachSec) setPhase(world, f, 'leap'); break;
    case 'leap':
      if (t >= BOARD.leapSec) { f.posAt = world.lastNow; f.gapAt = world.lastNow + 700; setPhase(world, f, 'fight'); }
      break;
    case 'fight': {
      if (f.hp <= 0) { beginDown(world, f, 'fell'); break; }
      stepRaid(world, f);
      if (f.phase !== 'fight') break;
      const prefix = prefixOf(f.targetShipId), c = host.count(prefix);
      // Waves: the next one comes up from the hatches once the deck has thinned out (never more than maxAlive at once).
      if (f.spawned < f.waves.length) {
        const size = f.waves[f.spawned]!;
        if (c.alive + size <= BOARD.maxAlive) {
          f.gapAt ??= world.lastNow + BOARD.waveGapSec * 1000;
          if (world.lastNow >= f.gapAt) spawnWave(world, f, target, host);
        } else f.gapAt = null;
      } else if (c.alive === 0 && !f.bossSpawned) {
        // Every regular defender is down (and all have come out): the captain.
        spawnBoss(world, f, target, host); setPhase(world, f, 'boss_intro');
      }
      break;
    }
    case 'boss_intro':
      if (f.hp <= 0) { beginDown(world, f, 'fell'); break; }
      stepRaid(world, f);
      if (f.phase === 'boss_intro' && t >= BOARD.introSec) { f.bossAlive = true; setPhase(world, f, 'boss'); }
      break;
    case 'boss': {
      if (f.hp <= 0) { beginDown(world, f, 'fell'); break; }
      stepRaid(world, f);
      if (f.phase !== 'boss') break;
      const h = host.hpOf(bossIdOf(f.targetShipId));
      if (!h || h.hp <= 0) { f.bossAlive = false; host.despawn(prefixOf(f.targetShipId)); setPhase(world, f, 'victory'); }
      break;
    }
    case 'victory': if (t >= BOARD.victorySec) setPhase(world, f, 'return'); break;
    case 'return': if (t >= BOARD.returnSec) { finish(world, f, target); return true; } break;
    case 'down': if (t >= BOARD.downSec) { raidHome(world, f); } break;
    case 'raid': if (t >= BOARD.raidSec) setPhase(world, f, 'slaughter'); break;
    case 'slaughter': if (t >= BOARD.slaughterSec) { setPhase(world, f, 'lost'); lose(world, f, target, home); return true; } break;
    default: break;
  }
  return false;
}

// ───────── Waves and the captain ─────────

function variantFor(kind: DefenderKind | 'ship_captain', hpMult: number, dmgMult: number): Partial<EnemyDef> {
  const base = ENEMIES[kind];
  return { hp: Math.ceil(base.hp * hpMult), attacks: base.attacks.map(a => ({ ...a, damage: round(a.damage * dmgMult, 1) })) };
}

function spawnWave(world: World, f: Fight, target: ServerShip, host: FightHost): void {
  const scale = boardScale(target.shipClass), hatches = boardHatches(target.shipClass);
  const n = f.waves[f.spawned]!;
  const first = f.waves.slice(0, f.spawned).reduce((a, k) => a + k, 0);
  for (let i = 0; i < n; i++) {
    const idx = first + i, kind = f.kinds[idx]!;
    const hatch = hatches[(idx + f.spawned) % hatches.length]!;
    const w = localToWorld(f.target, { x: hatch.x + (world.rng() - 0.5) * 1.6, z: hatch.z + (world.rng() - 0.5) * 1.6 });
    const p = localToWorld(f.target, f.pos);
    host.spawn({ id: `${prefixOf(target.id)}${idx}`, archetype: kind, x: w.x, z: w.z, heading: Math.atan2(p.x - w.x, p.z - w.z), variant: variantFor(kind, scale.hp, scale.dmg) });
  }
  f.spawned++; f.wave = f.spawned; f.gapAt = null;
  // A breather: the player recovers a little as each new wave comes up (never on the first).
  if (f.spawned > 1) f.hp = Math.min(BOARD.playerHp, f.hp + BOARD.playerHp * BOARD.waveHeal);
  world.emit({ e: 'boardfight_phase', shipId: f.targetShipId, phase: 'fight', wave: f.wave, waves: f.waves.length });
}

function spawnBoss(world: World, f: Fight, target: ServerShip, host: FightHost): void {
  const scale = bossScale(target.shipClass), door = localToWorld(f.target, bossDoor(target.shipClass)), p = localToWorld(f.target, f.pos);
  const id = bossIdOf(target.id);
  host.spawn({ id, archetype: 'ship_captain', x: door.x, z: door.z, heading: Math.atan2(p.x - door.x, p.z - door.z), variant: variantFor('ship_captain', scale.hp, scale.dmg) });
  host.hold(id, BOARD.introSec);
  f.bossSpawned = true;
  f.hp = Math.min(BOARD.playerHp, f.hp + BOARD.playerHp * BOARD.waveHeal);
}

// ───────── Your ship while you are away ─────────

/** The counter-boarding party: once, as the second wave comes up, on the ships big enough to field one. */
function stepRaid(world: World, f: Fight): void {
  const n = raidPartySize(targetClassOf(world, f));
  if (f.raidAt === null && !f.raidDone && f.spawned >= 2 && n > 0 && f.guards > 0) {
    f.raiders = n; f.raidAt = world.lastNow;
    const duel = guardsDuel(f.guards, n);
    f.raidGuardsWin = duel.guardsWin; f.raidGuardsLeft = duel.guardsLeft; f.raidSec = duel.sec;
    return;
  }
  if (f.raidAt !== null && !f.raidDone && (world.lastNow - f.raidAt) / 1000 >= f.raidSec) {
    f.raidDone = true; f.raiders = 0; f.raidAt = null;
    if (f.raidGuardsWin) f.guards = f.raidGuardsLeft;
    else { f.guards = 0; f.defeat = 'overrun'; f.invaders = n; raidHome(world, f, true); }
  }
}
const targetClassOf = (world: World, f: Fight): ShipClassId => world.ships.get(f.targetShipId)?.shipClass ?? 'light_skiff';

// ───────── Defeat ─────────

function beginDown(world: World, f: Fight, why: 'fell' | 'overrun'): void {
  f.defeat = why; f.hp = Math.max(0, f.hp);
  setPhase(world, f, 'down');
}

/** The defenders who are left cross to your ship (or, overrun, they are already there): then your guards fall. */
function raidHome(world: World, f: Fight, overrun = false): void {
  const host = book(world).host!;
  if (!overrun) f.invaders = Math.max(2, Math.min(5, host.count(prefixOf(f.targetShipId)).alive + (f.bossAlive ? 2 : 0)));
  host.despawn(prefixOf(f.targetShipId));
  f.raiders = 0; f.raidAt = null;
  setPhase(world, f, overrun ? 'slaughter' : 'raid');
}

// ───────── Endings ─────────

function release(world: World, f: Fight): void {
  const b = book(world);
  b.host?.despawn(prefixOf(f.targetShipId));
  b.byTarget.delete(f.targetShipId); b.byPlayer.delete(f.playerId);
  for (const id of [f.targetShipId, f.homeShipId]) {
    const s = world.ships.get(id);
    if (s && s.seizeLock === f.targetShipId) s.seizeLock = null;
  }
}

/** The encounter ended without a winner (a hull was lost, or it ran too long): nothing changes hands and everyone is released. */
function callOff(world: World, f: Fight): void {
  release(world, f);
  const target = world.ships.get(f.targetShipId);
  world.emit({ e: 'boardfight_done', playerId: f.playerId, shipId: f.targetShipId, homeShipId: f.homeShipId, ok: false, lost: false, shipClass: target?.shipClass ?? 'light_skiff', name: target?.name ?? 'the prize' });
  if (world.ships.get(f.homeShipId)?.crew.some(c => c.playerId === f.playerId)) world.emit({ e: 'returned_aboard', playerId: f.playerId, shipId: f.homeShipId });
}

/** The captain fell: the ship is yours (cargo and gold to your hold, the prize in your profile: the same payout as a seize). */
function finish(world: World, f: Fight, target: ServerShip): void {
  release(world, f); // first: this encounter can never pay out twice
  payPrize(world, { playerId: f.playerId, homeShipId: f.homeShipId, target, offer: f.offer, at: { x: f.target.x, z: f.target.z } }, (won, gold, prize) => {
    world.emit({ e: 'boardfight_done', playerId: f.playerId, shipId: target.id, homeShipId: f.homeShipId, ok: true, lost: false, shipClass: target.shipClass, name: target.name, cargo: won, gold, prize });
  });
}

/** Game over: your ship was taken. Every crew member's voyage ends as 'captured', your hull leaves the world, and the prize ship goes back to sea. */
function lose(world: World, f: Fight, target: ServerShip, home: ServerShip): void {
  release(world, f);
  world.emit({ e: 'boardfight_done', playerId: f.playerId, shipId: target.id, homeShipId: home.id, ok: false, lost: true, shipClass: target.shipClass, name: target.name });
  world.shipCaptured(home, target.id);   // ends each crew member's voyage (outcome 'captured') and returns them to the lobby
  world.removeShip(home);
}

/** How many of the regular defenders that have come up are dead (a corpse that was cleared away counts too). */
function deadDefenders(f: Fight, host: FightHost | null | undefined): number {
  if (!host) return 0;
  let n = 0;
  for (let i = 0; i < f.kinds.length; i++) {
    const idx = i, spawned = idx < f.waves.slice(0, f.spawned).reduce((a, k) => a + k, 0);
    if (!spawned) continue;
    const h = host.hpOf(`${prefixOf(f.targetShipId)}${idx}`);
    if (!h || h.hp <= 0) n++;
  }
  return n;
}

// ───────── Snapshot ─────────

/** ShipPublic.boardFight for the TARGET ship of an encounter, else undefined. */
export function boardFightPublic(world: World, ship: ServerShip): BoardFightPublic | undefined {
  const f = ship.seizeLock === ship.id ? books.get(world)?.byTarget.get(ship.id) : undefined;
  if (!f) return undefined;
  const host = books.get(world)?.host;
  const left = f.kinds.length - deadDefenders(f, host);
  const boss = f.bossSpawned ? host?.hpOf(bossIdOf(f.targetShipId)) : null;
  return {
    phase: f.phase, phaseSec: round(sec(world, f), 2), approachSec: f.approachSec, seed: f.seed, byPlayerId: f.playerId, homeShipId: f.homeShipId, side: f.side,
    wave: f.wave, waves: f.waves.length, left: Math.max(0, left), total: f.kinds.length,
    ...(boss ? { boss: { hp: Math.max(0, Math.ceil(boss.hp)), maxHp: boss.maxHp } } : {}),
    guards: f.guards, guardsMax: f.guardsMax, raiders: f.raiders,
    ...(f.raidAt !== null ? { raidSec: round((world.lastNow - f.raidAt) / 1000, 2) } : {}),
    look: f.look,
  };
}

/** YouState.fight: your own state on the enemy deck. */
export function fightYou(world: World, playerId: string): YouFight | null {
  const f = books.get(world)?.byPlayer.get(playerId);
  if (!f) return null;
  const host = books.get(world)?.host;
  const boss = f.bossSpawned ? host?.hpOf(bossIdOf(f.targetShipId)) : null;
  return {
    shipId: f.targetShipId, phase: f.phase, pos: [round(f.pos.x, 3), round(f.pos.z, 3), round(f.pos.yaw, 3)], corr: f.corr,
    hp: Math.max(0, Math.ceil(f.hp)), maxHp: BOARD.playerHp, wave: f.wave, waves: f.waves.length, left: Math.max(0, f.kinds.length - deadDefenders(f, host)),
    ...(boss ? { boss: { hp: Math.max(0, Math.ceil(boss.hp)), maxHp: boss.maxHp } } : {}),
  };
}

// ───────── The combat system's view of you ─────────

/** Where you stand in the world (the target is pinned, so this is a fixed transform). */
function worldPos(world: World, f: Fight): { x: number; z: number } | null {
  const target = world.ships.get(f.targetShipId);
  return target ? localToWorld(f.target, f.pos) : null;
}

/** The CombatSystem's view of a fighting player, or null if this player is not in a boarding fight. Weapons work only in the live phases. */
export function fightView(world: World, playerId: string): CombatantView | null {
  const f = books.get(world)?.byPlayer.get(playerId);
  if (!f) return null;
  const p = worldPos(world, f);
  if (!p) return null;
  return { id: playerId, x: p.x, z: p.z, hp: Math.max(0, f.hp), maxHp: BOARD.playerHp, alive: f.hp > 0 && f.phase !== 'down' && f.phase !== 'raid' && f.phase !== 'slaughter' && f.phase !== 'lost', ashore: true, stance: isLivePhase(f.phase) ? 'island' : 'post' };
}
export function fightingPlayers(world: World): string[] { return [...(books.get(world)?.byPlayer.keys() ?? [])]; }

/** Damage from a defender. Returns true if it was taken by a fighting player (so the combat host does not also hurt a swimmer). */
export function fightDamage(world: World, playerId: string, amount: number): boolean {
  const f = books.get(world)?.byPlayer.get(playerId);
  if (!f) return false;
  if (isLivePhase(f.phase) && amount > 0 && f.hp > 0) f.hp = Math.max(0, f.hp - amount * BOARD.playerDamageMult);
  return true;
}

/** Is this world point on the deck of a ship where a boarding fight is live (so a defender may stand there)? */
export function fightStandable(world: World, x: number, z: number): boolean {
  const b = books.get(world);
  if (!b || b.byTarget.size === 0) return false;
  for (const f of b.byTarget.values()) {
    if (!isLivePhase(f.phase) && f.phase !== 'down') continue;
    const target = world.ships.get(f.targetShipId);
    if (!target) continue;
    const l = worldToLocal(f.target, { x, z });
    if (inDeckBounds(target.shipClass, l.x, l.z)) return true;
  }
  return false;
}

// ───────── Walking the enemy deck ─────────

/** A deck_pos while you fight: the same rules as your own deck (bounds, walking speed, a muted stream after repeated rejects). */
export function fightDeckPos(world: World, playerId: string, x: number, z: number, yaw: number): 'ok' | 'ignored' | 'rejected' {
  const f = books.get(world)?.byPlayer.get(playerId);
  const target = f && world.ships.get(f.targetShipId);
  if (!f || !target || !isLivePhase(f.phase) || f.hp <= 0) return 'ignored';
  const now = world.lastNow;
  if (now < f.mutedUntil) return 'ignored';
  const dt = Math.max((now - f.posAt) / 1000, DECK.posMinDt);
  const maxStep = DECK.walkSpeed * DECK.runMult * dt * DECK.posSlack + DECK.posPad;
  const ok = Number.isFinite(x) && Number.isFinite(z) && Number.isFinite(yaw) && inDeckBounds(target.shipClass, x, z) && Math.hypot(x - f.pos.x, z - f.pos.z) <= maxStep;
  if (!ok) {
    f.corr++;
    f.rejects = f.rejects.filter(t => now - t < DECK.rejectWindowSec * 1000); f.rejects.push(now);
    if (f.rejects.length >= DECK.rejectMax) { f.mutedUntil = now + DECK.muteSec * 1000; f.rejects = []; }
    return 'rejected';
  }
  f.pos.x = x; f.pos.z = z; f.pos.yaw = yaw; f.posAt = now;
  return 'ok';
}

