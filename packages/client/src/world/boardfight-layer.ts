// SHIP-TO-SHIP BOARDING FIGHT, drawn (rules/boardfight.ts is the flow; world/seize-layer.ts is the template this follows).
// Everything here is a pure function of ShipPublic.boardFight / YouState.fight, so every client sees the same choreography
// without per-figure traffic. The enemy defenders and the captain are NOT drawn here: the server streams them as ordinary
// enemies ('bf:*' ids, EnemyViews); this layer only gives them a floor (deckY via setEnemyGroundOverride).
//
//   approach   nothing special (your ship glides alongside; your own deck figure is untouched)
//   leap       your figure runs to the rail and arcs onto the enemy deck (world-space arc, no cut); the home crew is replaced by guards
//   fight..    the walker (world/onboard.ts) drives your figure on the enemy deck from you.fight.pos; hatches puff when a wave comes up
//   boss_intro camera shake + dust at the captain's door
//   victory    your figure cheers;  return: it arcs back to your rail (the walk ship is your own again)
//   down       your figure falls and stays down; raid: invaders leap to your ship; slaughter: they cut the guards down; lost: voyage over
// Guards: `boardFight.guards` friendly crew stand at the rail facing the prize; a counter-boarding party (`raiders`) leaps over
// and duels them, the outcome read from guardsSim (so all clients agree).
import * as THREE from 'three';
import {
  BOARD, boardHatches, boardTakeoff, bossDoor, defaultLook, guardsSim, SHIP_CLASSES,
  type BoardFightPublic, type BoardPhase, type FactionId, type ShipClassId, type ShipPublic, type YouFight, type YouState,
} from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { Character, Pose } from './characters';
import { createSailorCharacter, createPaladinCharacter, createPirateCharacter, preloadPaladin, preloadPirate } from './characters/model-character';
import { worldShake } from './camera-shake';
import { fightKit, type DrivePose } from './crew';
import type { Effects } from './effects';
import * as EnemyViews from './enemies-view';
import type { ShipRef } from './swimmers';

// ───────── Pure helpers (tested in boardfight-layer.test.ts) ─────────

export type Site = 'home' | 'enemy';
/** On which ship your own figure is in a phase: null = the normal deck life (approach, and once the fight is over). */
export function figureSite(phase: BoardPhase): Site | null {
  switch (phase) {
    case 'approach': case 'done': return null;
    case 'return': return 'home';
    default: return 'enemy';
  }
}
/** Phases where the walker owns your figure on the enemy deck (the server accepts deck_pos and combat). */
export const walkerLive = (phase: BoardPhase | undefined): boolean => phase === 'fight' || phase === 'boss_intro' || phase === 'boss';
/** Phases where the home crew is replaced by the guards and the prize's own deck crew is hidden. */
export const replacesCrew = (phase: BoardPhase): boolean => phase !== 'approach' && phase !== 'done';

/** The ship your body walks / is shown on: the enemy while you are out on its deck, else your own ship. */
export function walkShipId(you: Pick<YouState, 'shipId' | 'fight'> | null | undefined): string | null {
  if (!you) return null;
  const f = you.fight;
  return f && figureSite(f.phase) === 'enemy' ? f.shipId : you.shipId;
}

export const LEAP_ARC_M = 1.9;
/** The scripted leap finishes this share of the server's phase time early, so the hand-over to the walker never waits on a packet. */
export const LEAP_VIS_SEC = BOARD.leapSec * 0.9;
export const LEAP_RUN_SEC = 0.3;
export const RETURN_VIS_SEC = BOARD.returnSec * 0.9;
export const RAIDER_LEAP_SEC = 0.85;
export const RAIDER_GAP_SEC = 0.35;

export interface V3 { x: number; y: number; z: number }
/** A point along a jump from a to b (k 0..1): straight line plus a sine arc of `height` metres. */
export function arcPoint(a: V3, b: V3, k: number, height = LEAP_ARC_M): V3 {
  const u = Math.min(1, Math.max(0, k));
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u + Math.sin(Math.PI * u) * height, z: a.z + (b.z - a.z) * u };
}

export type LeapStage = { stage: 'run'; k: number } | { stage: 'arc'; k: number } | { stage: 'done'; k: 1 };
/** Where the scripted leap is at `sec` into the leap phase: run to the rail (0..runSec), arc across, then done (hand over to the walker). */
export function leapStage(sec: number, runSec = LEAP_RUN_SEC, totalSec = LEAP_VIS_SEC): LeapStage {
  if (sec < runSec) return { stage: 'run', k: runSec > 0 ? Math.max(0, sec) / runSec : 1 };
  if (sec >= totalSec) return { stage: 'done', k: 1 };
  return { stage: 'arc', k: (sec - runSec) / Math.max(1e-6, totalSec - runSec) };
}

/** Ship-local spots of your guards on the home ship, facing the prize. `side` = which side of the prize your ship lies on. */
export function guardSpot(home: ShipClassId, side: 1 | -1, j: number, n: number): { x: number; z: number; yaw: number } {
  const c = SHIP_CLASSES[home];
  const span = c.length * 0.42, z = n <= 1 ? 0 : -span / 2 + (span * j) / (n - 1);
  return { x: -side * c.beam * 0.17, z, yaw: -side * Math.PI / 2 };
}
/** Where a counter-boarding raider lands (home-local), next to the guard it fights. */
export function raiderSpot(home: ShipClassId, side: 1 | -1, i: number, n: number): { x: number; z: number; yaw: number } {
  const g = guardSpot(home, side, n <= 0 ? 0 : i % n, Math.max(1, n));
  return { x: g.x - side * SHIP_CLASSES[home].beam * 0.12, z: g.z, yaw: side * Math.PI / 2 };
}
/** Deterministic number of invaders in the defeat branch (2..5). */
export const invaderCount = (seed: number): number => Math.max(2, Math.min(5, 2 + Math.floor(Math.max(0, Math.min(0.999, seed)) * 4)));

/** Guards alive and raiders alive `sec` into the counter-boarding duel (every client uses this, the server resolves it identically). */
export function duelAt(guards0: number, raiders0: number, sec: number): { guards: number; raiders: number } {
  const s = guardsSim(guards0, raiders0, Math.max(0, sec));
  return { guards: s.guards, raiders: s.raiders };
}
/** When (s into the duel) each guard / raider falls. Deaths take the highest index first, so index < alive count = still standing. */
export function duelDeaths(guards0: number, raiders0: number): { guards: number[]; raiders: number[] } {
  const out = { guards: [] as number[], raiders: [] as number[] };
  let g = guards0, r = raiders0;
  for (let i = 1; i <= 6000 && g > 0 && r > 0; i++) {
    const s = duelAt(guards0, raiders0, i * 0.1);
    while (s.guards < g) { out.guards.push(i * 0.1); g--; }
    while (s.raiders < r) { out.raiders.push(i * 0.1); r--; }
  }
  return out;
}
/** Slaughter: when the k-th guard falls (s into the phase); the last one early enough to leave a beat of triumph. */
export function slaughterDeath(k: number, n: number, sec = BOARD.slaughterSec): number {
  return sec * 0.15 + ((k + 0.5) / Math.max(1, n)) * sec * 0.7;
}
/** 0..1 how far a figure that fell at `at` has toppled `now`. */
export const fallK = (now: number, at: number, over = 0.45): number => Math.min(1, Math.max(0, (now - at) / over));

/** The own figure's ship-local feet while walking the enemy deck: the walker's pose (live) or the server's position (leap landing / after). */
export function handoverPose(fight: Pick<YouFight, 'pos'>, drive: Pick<DrivePose, 'x' | 'z' | 'yaw'> | null): { x: number; z: number; yaw: number } {
  return drive ? { x: drive.x, z: drive.z, yaw: drive.yaw } : { x: fight.pos[0], z: fight.pos[1], yaw: fight.pos[2] };
}

/** World ground helper kept pure for tests: deck-local -> world (heading h: forward (sin h, cos h), local +x (cos h, -sin h)). */
export function localToWorld2(ship: { x: number; z: number; heading: number }, x: number, z: number): { x: number; z: number } {
  const s = Math.sin(ship.heading), c = Math.cos(ship.heading);
  return { x: ship.x + x * c + z * s, z: ship.z - x * s + z * c };
}

// ───────── The layer ─────────

interface Fig { char: Character; a: number; target: number; fell: number; pose: Pose | null }
interface Entry {
  key: string;
  bf: BoardFightPublic;
  homeId: string; targetId: string;
  /** Phase clock (s) following the server's. */
  phase: BoardPhase; sec: number; serverSec: number;
  /** Raid clock (s into the counter-boarding duel). */
  raidSec: number; raidServer: number;
  figs: Map<string, Fig>;
  /** Guards: the count to lay out, remembered when the duel / slaughter starts. */
  guards0: number; layout: number; raidParty: number; overrun: boolean; sawRaidPhase: boolean; invaders: number;
  wave: number;
  leaving: number;
  deaths: { guards: number[]; raiders: number[] } | null; deathsKey: string;
}
interface Fighter {
  key: string; char: Character; phase: BoardPhase; sec: number;
  /** Where the leap / return starts (world) and the current pose, target-local. */
  from: THREE.Vector3 | null;
  fp: { x: number; y: number; z: number; yaw: number; walking: boolean };
  pose: Pose | null; jumped: boolean; down: boolean; targetId: string; homeId: string;
}

export interface BoardFrame {
  t: number; dt: number; quality: Quality;
  myPlayerId: string | null;
  fight: YouFight | null;
  ship: (id: string) => ShipRef | null;
  factionOf: (id: string) => FactionId | 'npc' | null;
  fx: Effects;
  /** The walker's pose (ship-local on the enemy ship) in the live phases, from world/onboard.ts. */
  drive: DrivePose | null;
  /** Your figure on the home deck (home-local), where the leap starts from. */
  homeFigure: () => { x: number; y: number; z: number } | null;
  /** First-person on-board camera: hide the body. */
  hidden: boolean;
}

const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), tmp3 = new THREE.Vector3();
const q = new THREE.Quaternion(), qYaw = new THREE.Quaternion(), qFall = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), RIGHT = new THREE.Vector3(1, 0, 0);
const DUST = new THREE.Color(0x9a8a70);
const GOLD = new THREE.Color(0xf2c14e);
const FADE_OUT_SEC = 0.6;
const hash = (s: string): number => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return Math.abs(h); };

export class BoardFightLayer {
  private entries = new Map<string, Entry>();
  private fighter: Fighter | null = null;
  /** The live fight's target ship (for the enemies' floor). */
  private ground: { ref: ShipRef; cls: ShipClassId } | null = null;
  private scratch = new THREE.Vector3();
  /** Ships with a fight this frame (reused: cleared at the start of update()). */
  private readonly seenIds = new Set<string>();

  constructor(private scene: THREE.Scene) {
    preloadPaladin();
    preloadPirate();   // your own crew's guards are Void Pirates
    // Boarding enemies ('bf:*') stand on the pinned enemy deck: its height at the world point. (Another module owns enemies-view.)
    this.setGround((x, z, id) => (id.startsWith('bf:') ? this.deckWorldY(x, z) : null));
  }

  private setGround(fn: ((x: number, z: number, id: string) => number | null) | null): void {
    (EnemyViews as unknown as { setEnemyGroundOverride?: (f: typeof fn) => void }).setEnemyGroundOverride?.(fn);
  }

  /** World height of the enemy deck at a world point (null: no fight deck there), for EnemyViews. */
  deckWorldY(x: number, z: number): number | null {
    const g = this.ground;
    if (!g) return null;
    const r = g.ref, s = Math.sin(r.heading), c = Math.cos(r.heading), dx = x - r.x, dz = z - r.z;
    const lx = dx * c - dz * s, lz = dx * s + dz * c;
    const half = SHIP_CLASSES[g.cls].length / 2;
    const zc = Math.max(-half, Math.min(half, lz));
    r.vis.body.localToWorld(this.scratch.set(lx, r.vis.deckAt(zc), zc));
    return this.scratch.y;
  }

  /** True while the layer replaces this ship's own deck crew (the prize's defenders come from the hatches; your crew became guards). */
  replaces(shipId: string): boolean {
    for (const e of this.entries.values()) if ((e.homeId === shipId || e.targetId === shipId) && replacesCrew(e.phase)) return true;
    return false;
  }
  /** Your own deck figure on the home ship stays hidden while the fighter stands in for it. */
  hidesOwn(): boolean { return this.fighter !== null; }
  /** Your figure's character while the layer draws it (combat plays its clips on it), else null. */
  ownCharacter(): Character | null { return this.fighter?.char ?? null; }
  /** Your figure as ship-local feet on `shipId` (the walk ship), or null when the layer does not own the body there. */
  ownPoseOn(shipId: string, ships: (id: string) => ShipRef | null): { x: number; y: number; z: number; yaw: number; walking: boolean } | null {
    const f = this.fighter;
    if (!f) return null;
    if (shipId === f.targetId) return f.fp;
    if (shipId !== f.homeId) return null;
    // On the home ship: through world space (hulls are parallel).
    const t = ships(f.targetId), h = ships(f.homeId);
    if (!t || !h) return null;
    t.vis.body.localToWorld(tmp.set(f.fp.x, f.fp.y, f.fp.z));
    h.vis.body.worldToLocal(tmp);
    return { x: tmp.x, y: tmp.y, z: tmp.z, yaw: f.fp.yaw, walking: f.fp.walking };
  }

  update(ships: readonly ShipPublic[], f: BoardFrame): void {
    // The enemies' floor is set by draw() below and must still be there when EnemyViews asks for it later in the frame (and until the next update): reset it FIRST, never after.
    this.ground = null;
    const seen = this.seenIds; seen.clear();
    let mine: { s: ShipPublic; e: Entry } | null = null;
    for (const s of ships) {
      const bf = s.boardFight;
      if (!bf) continue;
      seen.add(s.id);
      const key = `${bf.byPlayerId}:${bf.seed}`;
      let e = this.entries.get(s.id);
      if (e && e.key !== key) { this.remove(s.id); e = undefined; }
      if (!e) {
        e = {
          key, bf, homeId: bf.homeShipId, targetId: s.id, phase: bf.phase, sec: bf.phaseSec, serverSec: bf.phaseSec, raidSec: 0, raidServer: -1,
          figs: new Map(), guards0: bf.guards, layout: Math.max(1, bf.guards), raidParty: 0, overrun: false, sawRaidPhase: false, invaders: 0, wave: bf.wave, leaving: 0, deaths: null, deathsKey: '',
        };
        this.entries.set(s.id, e);
      }
      e.leaving = 0;
      e.bf = bf;
      this.clock(e, bf, f.dt);
      this.draw(e, s, ships, f);
      if (bf.byPlayerId === f.myPlayerId) mine = { s, e };
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      // The encounter is over (or out of range): the figures fade where they stand and are then released.
      if (e.leaving <= 0) e.leaving = FADE_OUT_SEC;
      e.leaving -= f.dt;
      for (const g of e.figs.values()) this.fade(g, 0, f.dt);
      if (e.leaving <= 0 || !f.ship(id)) this.remove(id);
    }
    this.stepFighter(mine, ships, f);
    if (!mine || !f.fight || !walkerLive(f.fight.phase)) { worldShake.set('boardfight', 0); }
  }

  private clock(e: Entry, bf: BoardFightPublic, dt: number): void {
    if (bf.phase !== e.phase) { e.phase = bf.phase; e.sec = bf.phaseSec; e.serverSec = bf.phaseSec; }
    else if (bf.phaseSec !== e.serverSec) {
      e.serverSec = bf.phaseSec;
      const err = bf.phaseSec - e.sec;
      e.sec = Math.abs(err) > 0.5 ? bf.phaseSec : e.sec + err * 0.35;
    }
    e.sec += dt;
    if (bf.raiders > 0) {
      if (bf.raidSec !== undefined && bf.raidSec !== e.raidServer) {
        const first = e.raidServer < 0;
        e.raidServer = bf.raidSec;
        const err = bf.raidSec - e.raidSec;
        e.raidSec = first || Math.abs(err) > 0.5 ? bf.raidSec : e.raidSec + err * 0.35;
      }
      e.raidSec += dt;
    } else { e.raidSec = 0; e.raidServer = -1; }
  }

  // ───────── Figures ─────────

  private fade(g: Fig, target: number, dt: number): void {
    g.target = target;
    const a = target <= 0 && g.a < 0.02 ? 0 : g.a + (target - g.a) * Math.min(1, dt * 8);
    if (Math.abs(a - g.a) > 0.004 || (a === 0 && g.a !== 0)) { g.a = a; g.char.setFade(a); }
    g.char.root.visible = g.a > 0.01;
  }

  private figFor(e: Entry, id: string, kind: 'guard' | 'raider', f: BoardFrame): Fig {
    let g = e.figs.get(id);
    if (g) return g;
    const bf = e.bf;
    const owner: FactionId | 'npc' = kind === 'guard' ? (f.factionOf(e.homeId) ?? 'npc') : 'npc';
    const look = defaultLook(`${bf.byPlayerId}:${bf.seed}:${id}`);
    // The guards are the boarding player's crew: in YOUR fight they are your ship's NPC sailors, the Void Pirates (they hold your deck when the raiders leap over).
    // The raiders who counter-board are the enemy: Paladins.
    const made = { look, role: kind === 'guard' ? 'crew' as const : 'smuggler' as const, owner, quality: f.quality, mocapCombat: true };
    const char = kind === 'raider' ? createPaladinCharacter(made) : bf.byPlayerId === f.myPlayerId ? createPirateCharacter(made) : createSailorCharacter(made);
    const kit = fightKit(`${bf.byPlayerId}:${id}`);
    char.setWeapon(kit.weapon); char.setCarry(kit.weapon); char.setDrawn(true);
    char.setFade(0);
    this.scene.add(char.root);
    g = { char, a: 0, target: 0, fell: 0, pose: null };
    e.figs.set(id, g);
    return g;
  }

  /** Put a figure at a ship-local spot of `ref` (deck height included), facing `yaw` (ship-local), toppled by `fall`. */
  private place(g: Fig, ref: ShipRef, x: number, z: number, yaw: number, fall: number): void {
    const root = g.char.root;
    ref.vis.body.localToWorld(root.position.set(x, ref.vis.deckAt(z), z));
    ref.vis.body.getWorldQuaternion(q);
    root.quaternion.copy(q).multiply(qYaw.setFromAxisAngle(UP, yaw));
    if (fall > 0) { root.quaternion.multiply(qFall.setFromAxisAngle(RIGHT, -Math.PI / 2 * fall)); root.position.y += 0.12 * fall; }
  }

  private pose(g: Fig, p: Pose): void { if (g.pose !== p) { g.pose = p; g.char.setPose(p); } }

  private draw(e: Entry, ts: ShipPublic, ships: readonly ShipPublic[], f: BoardFrame): void {
    const target = f.ship(e.targetId), home = f.ship(e.homeId);
    const homeCls = ships.find((s) => s.id === e.homeId)?.shipClass;
    if (!target || !home || !homeCls) return;
    target.vis.body.updateMatrixWorld(true);
    home.vis.body.updateMatrixWorld(true);
    const bf = e.bf, side = bf.side, phase = e.phase;
    const mineFight = bf.byPlayerId === f.myPlayerId;
    if (walkerLive(phase) && mineFight) this.ground = { ref: target, cls: ts.shipClass };

    // Hatches puff when a new wave comes up; the captain's door shakes when he enters.
    if (bf.wave !== e.wave) {
      e.wave = bf.wave;
      if (walkerLive(phase)) for (const h of boardHatches(ts.shipClass)) { target.vis.body.localToWorld(tmp.set(h.x, target.vis.deckAt(h.z) + 0.2, h.z)); f.fx.puff(tmp.x, tmp.y, tmp.z, 10, DUST, 0.55); }
    }
    if (phase === 'boss_intro' && mineFight) {
      const d = bossDoor(ts.shipClass);
      target.vis.body.localToWorld(tmp.set(d.x, target.vis.deckAt(d.z) + 1, d.z));
      if (Math.random() < f.dt * 14) f.fx.puff(tmp.x, tmp.y, tmp.z, 4, DUST, 0.5);
      worldShake.set('boardfight', 0.55 * Math.max(0, 1 - e.sec / BOARD.introSec));
    }

    // ── Guards on your ship ──
    const wantGuards = replacesCrew(phase) && e.leaving <= 0;
    if (bf.raiders > 0) e.raidParty = Math.max(e.raidParty, bf.raiders);
    if (phase === 'raid') e.sawRaidPhase = true;
    if (phase === 'slaughter' && !e.sawRaidPhase && e.raidParty > 0) e.overrun = true;
    const inRaidDuel = bf.raiders > 0 && !!wantGuards;
    const defeat = phase === 'raid' || phase === 'slaughter' || phase === 'lost';
    if (!inRaidDuel && !defeat) e.guards0 = Math.max(bf.guards, 0);
    if (inRaidDuel) e.guards0 = bf.guardsMax;
    if (defeat && e.invaders === 0) { e.invaders = e.overrun ? 0 : invaderCount(bf.seed); }
    const nGuards = inRaidDuel ? bf.guardsMax : defeat ? Math.max(e.guards0, bf.guards) : bf.guards;
    if (inRaidDuel) e.layout = bf.guardsMax;
    else if (e.raidParty === 0) e.layout = Math.max(1, bf.guards);
    const layoutN = e.layout;

    let duelG = nGuards, duelR = bf.raiders;
    if (inRaidDuel) {
      const key = `${bf.guardsMax}/${bf.raiders}`;
      if (e.deathsKey !== key) { e.deathsKey = key; e.deaths = duelDeaths(bf.guardsMax, bf.raiders); }
      const s = duelAt(bf.guardsMax, bf.raiders, e.raidSec);
      duelG = s.guards; duelR = s.raiders;
    }
    const guardAt = (j: number) => guardSpot(homeCls, side, j, layoutN);
    for (let j = 0; j < Math.max(nGuards, e.figs.size ? bf.guardsMax : 0); j++) {
      const id = `g${j}`;
      if (!wantGuards && !e.figs.has(id)) continue;
      const g = this.figFor(e, id, 'guard', f);
      const sp = guardAt(j);
      let fall = 0, show = wantGuards && j < nGuards;
      let pose: Pose = 'idle';
      if (inRaidDuel) {
        const aliveG = j < duelG;
        if (!aliveG) { const k = bf.guardsMax - 1 - j; fall = fallK(e.raidSec, e.deaths?.guards[k] ?? 0); show = true; pose = 'hurt'; }
        else if (duelR > 0) pose = 'slash';
      } else if (defeat) {
        // Raid / slaughter: the invaders cut them down, one after another; overrun: they are already lying there.
        const n = Math.max(1, e.guards0);
        if (phase === 'lost') { fall = 1; pose = 'hurt'; show = j < n || e.overrun; }
        else if (e.overrun) { fall = 1; pose = 'hurt'; show = true; }
        else {
          const k = e.guards0 - 1 - j;
          const at = k >= 0 ? slaughterDeath(k, e.guards0) : Infinity;
          if (phase === 'slaughter' && e.sec >= at) { fall = fallK(e.sec, at); pose = 'hurt'; } else if (phase === 'slaughter') pose = 'slash';
          show = j < e.guards0;
        }
      }
      if (!show) { this.fade(g, 0, f.dt); continue; }
      this.place(g, home, sp.x, sp.z, sp.yaw, fall);
      this.pose(g, fall > 0 ? 'hurt' : pose);
      this.fade(g, 1, f.dt);
      g.char.update(f.dt, f.t);
    }
    // Guards beyond the layout (count dropped): fade out leftovers.
    for (const [id, g] of e.figs) if (id[0] === 'g' && Number(id.slice(1)) >= Math.max(nGuards, bf.guardsMax) && g.a > 0) this.fade(g, 0, f.dt);

    // ── Counter-boarding party (mid-fight) and the invaders of the defeat branch ──
    const R = inRaidDuel ? bf.raiders : 0;
    const invaders = defeat && !e.overrun ? e.invaders : 0;
    const total = Math.max(R, invaders, e.raidParty > 0 && (inRaidDuel || e.overrun) ? e.raidParty : 0);
    for (let i = 0; i < Math.max(total, 0); i++) {
      const id = `r${i}`;
      const g = this.figFor(e, id, 'raider', f);
      const sp = raiderSpot(homeCls, side, i, layoutN);
      const t0 = i * (inRaidDuel ? RAIDER_GAP_SEC : 0.3);
      const clock = inRaidDuel ? e.raidSec : phase === 'raid' ? e.sec : e.sec + BOARD.raidSec;
      let fall = 0, pose: Pose = 'slash', visible = clock >= t0 - 0.001;
      if (e.overrun) { visible = true; }
      const k = (clock - t0) / RAIDER_LEAP_SEC;
      const fromX = side * SHIP_CLASSES[ts.shipClass].beam * 0.4;
      if (!e.overrun && k < 1) {
        // Over the rail: target deck -> your deck, a low arc.
        target.vis.body.localToWorld(tmp.set(fromX, target.vis.deckAt(sp.z), sp.z));
        home.vis.body.localToWorld(tmp2.set(sp.x, home.vis.deckAt(sp.z), sp.z));
        const p = arcPoint(tmp, tmp2, k, 1.2);
        g.char.root.position.set(p.x, p.y, p.z);
        target.vis.body.getWorldQuaternion(q);
        g.char.root.quaternion.copy(q).multiply(qYaw.setFromAxisAngle(UP, sp.yaw));
        this.pose(g, 'run');
      } else {
        if (inRaidDuel) {
          const dead = i >= duelR;
          if (dead) { const kk = R - 1 - i; fall = fallK(e.raidSec, e.deaths?.raiders[kk] ?? 0); pose = 'hurt'; }
          else if (duelG === 0) pose = 'cheer';
        } else if (e.overrun) {
          const s = duelAt(bf.guardsMax, e.raidParty, 1e5);
          if (i >= s.raiders) { fall = 1; pose = 'hurt'; } else pose = 'cheer';
        } else {
          // Slaughter: they cut guards down, then cheer.
          const left = phase === 'raid' ? e.guards0 : Math.max(0, e.guards0 - Math.floor((e.sec - BOARD.slaughterSec * 0.15) / Math.max(0.01, BOARD.slaughterSec * 0.7 / Math.max(1, e.guards0))));
          pose = phase === 'lost' || left <= 0 ? 'cheer' : phase === 'raid' ? 'idle' : 'slash';
        }
        this.place(g, home, sp.x, sp.z, sp.yaw, fall);
        this.pose(g, fall > 0 ? 'hurt' : pose);
      }
      // Dead raiders of a won duel disappear once the party is called off (raiders back to 0 means the fight is decided).
      this.fade(g, visible ? 1 : 0, f.dt);
      g.char.update(f.dt, f.t);
    }
    if (total === 0 || (!inRaidDuel && !defeat)) for (const [id, g] of e.figs) if (id[0] === 'r') { this.fade(g, 0, f.dt); }
    // Blades meeting: sparks between the duellists now and then.
    if (inRaidDuel && duelG > 0 && duelR > 0 && Math.random() < f.dt * 3) {
      const sp = guardAt(0);
      home.vis.body.localToWorld(tmp3.set(sp.x - side * 0.7, home.vis.deckAt(sp.z) + 1.3, sp.z));
      f.fx.sparks(tmp3.x, tmp3.y, tmp3.z, 6, undefined, 2.5);
    }
  }

  // ───────── Your own figure ─────────

  private stepFighter(mine: { s: ShipPublic; e: Entry } | null, ships: readonly ShipPublic[], f: BoardFrame): void {
    const fight = f.fight;
    const site = fight ? figureSite(fight.phase) : null;
    if (!fight || !site || !mine) { this.dropFighter(); return; }
    const target = f.ship(fight.shipId), home = f.ship(mine.e.homeId);
    const homeCls = ships.find((s) => s.id === mine.e.homeId)?.shipClass;
    if (!target || !home || !homeCls) return;
    const ts = mine.s, bf = mine.e.bf;
    const key = `${bf.byPlayerId}:${bf.seed}`;
    let fg = this.fighter;
    if (fg && fg.key !== key) { this.dropFighter(); fg = null; }
    if (!fg) {
      const look = bf.look > 0 ? bf.look : defaultLook(bf.byPlayerId);
      const char = createSailorCharacter({ look, role: 'captain', owner: f.factionOf(mine.e.homeId) ?? 'npc', quality: f.quality, own: true, mocapCombat: true });
      char.setOwn(true);
      this.scene.add(char.root);
      fg = { key, char, phase: fight.phase, sec: 0, from: null, fp: { x: fight.pos[0], y: 0, z: fight.pos[1], yaw: fight.pos[2], walking: false }, pose: null, jumped: false, down: false, targetId: fight.shipId, homeId: mine.e.homeId };
      this.fighter = fg;
    }
    target.vis.body.updateMatrixWorld(true);
    home.vis.body.updateMatrixWorld(true);
    if (fight.phase !== fg.phase) {
      fg.phase = fight.phase;
      fg.sec = mine.e.phase === fight.phase ? mine.e.sec : 0;
      fg.from = null; fg.jumped = false;
      if (fight.phase === 'victory') { const p = fg.fp; target.vis.body.localToWorld(tmp.set(p.x, p.y + 1.2, p.z)); f.fx.sparkle(tmp.x, tmp.y, tmp.z, 14, GOLD); }
    }
    fg.sec += f.dt;
    const ch = fg.char, root = ch.root;
    const setLocal = (x: number, y: number, z: number, yaw: number, walking: boolean) => { fg!.fp = { x, y, z, yaw, walking }; };
    const deckY = (x: number, z: number) => target.vis.deckAt(z) + 0 * x;
    const faceFrom = (a: THREE.Vector3, b: THREE.Vector3): number => {
      target.vis.body.worldToLocal(tmp.copy(a)); target.vis.body.worldToLocal(tmp2.copy(b));
      return Math.atan2(tmp2.x - tmp.x, tmp2.z - tmp.z);
    };
    let pose: Pose = 'idle';
    switch (fight.phase) {
      case 'leap': {
        // Start: where your figure stood on the deck (captured on the first frame); the rail; the landing spot on the enemy deck.
        if (!fg.from) {
          const hf = f.homeFigure();
          const tk = boardTakeoff(homeCls, bf.side);
          const s0 = hf ?? { x: tk.x, y: home.vis.deckAt(tk.z), z: tk.z };
          fg.from = home.vis.body.localToWorld(new THREE.Vector3(s0.x, s0.y, s0.z));
        }
        const tk = boardTakeoff(homeCls, bf.side);
        const rail = home.vis.body.localToWorld(tmp3.set(tk.x, home.vis.deckAt(tk.z), tk.z)).clone();
        const land = target.vis.body.localToWorld(new THREE.Vector3(fight.pos[0], deckY(fight.pos[0], fight.pos[1]), fight.pos[1]));
        const st = leapStage(fg.sec);
        let p: V3, yaw: number;
        if (st.stage === 'run') { p = { x: fg.from.x + (rail.x - fg.from.x) * st.k, y: fg.from.y + (rail.y - fg.from.y) * st.k, z: fg.from.z + (rail.z - fg.from.z) * st.k }; yaw = faceFrom(fg.from, land); pose = 'run'; }
        else { p = arcPoint(rail, land, st.k); yaw = faceFrom(rail, land); pose = 'run'; if (st.stage === 'arc' && !fg.jumped) { fg.jumped = true; ch.jump?.(); } }
        tmp.set(p.x, p.y, p.z);
        root.position.copy(tmp);
        target.vis.body.worldToLocal(tmp);
        setLocal(tmp.x, tmp.y, tmp.z, yaw, st.stage === 'run');
        this.orient(root, target, yaw);
        break;
      }
      case 'fight': case 'boss_intro': case 'boss': {
        const hp = handoverPose(fight, f.drive);
        const y = f.drive?.y ?? deckY(hp.x, hp.z);
        const lift = ch.jumpLift?.() ?? 0;
        target.vis.body.localToWorld(root.position.set(hp.x, y + lift, hp.z));
        this.orient(root, target, hp.yaw);
        setLocal(hp.x, y, hp.z, hp.yaw, !!f.drive?.moving);
        pose = f.drive?.moving ? 'walk' : 'idle';
        break;
      }
      case 'return': {
        // Back over the rail: from where you stood to your own rail, then the walk ship is your own again.
        if (!fg.from) fg.from = target.vis.body.localToWorld(new THREE.Vector3(fg.fp.x, fg.fp.y, fg.fp.z));
        const tk = boardTakeoff(homeCls, bf.side);
        const end = home.vis.body.localToWorld(tmp3.set(tk.x, home.vis.deckAt(tk.z), tk.z)).clone();
        const k = fg.sec / RETURN_VIS_SEC;
        const p = arcPoint(fg.from, end, k);
        const yaw = faceFrom(fg.from, end);
        tmp.set(p.x, p.y, p.z);
        root.position.copy(tmp);
        target.vis.body.worldToLocal(tmp);
        setLocal(tmp.x, tmp.y, tmp.z, yaw, k < 1);
        this.orient(root, target, yaw);
        pose = 'run';
        if (!fg.jumped) { fg.jumped = true; ch.jump?.(); }
        break;
      }
      case 'victory': {
        const p = fg.fp;
        target.vis.body.localToWorld(root.position.set(p.x, p.y, p.z));
        this.orient(root, target, p.yaw);
        setLocal(p.x, p.y, p.z, p.yaw, false);
        pose = 'cheer';
        break;
      }
      default: {
        // down / raid / slaughter / lost: lying where you fell.
        const p = fg.fp;
        target.vis.body.localToWorld(root.position.set(p.x, p.y, p.z));
        this.orient(root, target, p.yaw);
        setLocal(p.x, p.y, p.z, p.yaw, false);
        if (!fg.down) { fg.down = true; ch.play('fall', 0.9, true); }
        pose = 'idle';
        break;
      }
    }
    if (!ch.playing() && fg.pose !== pose) { fg.pose = pose; ch.setPose(pose); }
    root.visible = !f.hidden;
    ch.update(f.dt, f.t);
    void ts;
  }

  private orient(root: THREE.Object3D, ref: ShipRef, yaw: number): void {
    ref.vis.body.getWorldQuaternion(q);
    root.quaternion.copy(q).multiply(qYaw.setFromAxisAngle(UP, yaw));
  }

  private dropFighter(): void {
    const f = this.fighter;
    if (!f) return;
    f.char.root.removeFromParent(); f.char.dispose();
    this.fighter = null;
  }

  private remove(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    for (const g of e.figs.values()) { g.char.root.removeFromParent(); g.char.dispose(); }
    this.entries.delete(id);
  }

  /** Everything gone (voyage end, disconnect, entity clear). */
  clear(): void {
    for (const id of [...this.entries.keys()]) this.remove(id);
    this.dropFighter();
    this.ground = null;
    worldShake.set('boardfight', 0);
  }

  dispose(): void { this.clear(); this.setGround(null); }
}
