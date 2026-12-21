// Server-authoritative land combat: validates intents, runs enemy AI, resolves hits with the shared pure rules.
// Decoupled from World through CombatHost so one adapter (worldCombatHost, wired by the integration owner next to
// stepSwimmers) is the only place that touches swimmers/LandStore. Runs from the same tick as stepSwimmers, after it.
// Nothing here is persisted except what the host writes back (equipped weapon, spent ammo).
import {
  ENEMIES, WEAPONS, scaleEnemyDamage, weaponDef, FISTS_ID, applyStatus, bearing, inEnemyAttack, makeRng, newDefender, newEnemyAi, newWeaponState,
  parryStagger, resolveHit, setGuard, weaponTiming, stepDefender, stepEnemy, stepWeapon, tryAttack, tryGuard, weaponHit,
  type CombatEvent, type CombatIntent, type CombatResult, type Defender, type DenyReason, type EnemyAi, type EnemyDef, type EnemyView, type HitInput,
  type Rng, type StatusEvent, type WeaponDef, type WeaponState,
} from '@ahoy/shared';
import { isFoundWeapon, type EnemyArchetypeId, type ItemId, type WeaponId } from '../../shared/src/mod/contract.js';
import type { Vec2 } from '../../shared/src/types.js';
import { landAt, segmentBlocked, blockedAt, steerAround } from '@ahoy/shared';

/** Enemy damage is balanced against ~100 HP; boarders have BOARDING.maxHp (30). Tuned here, not scattered. */
export const COMBAT_SERVER = {
  playerDamageScale: 0.3,
  /** Noise radii (m) that wake/alert enemies. */
  noiseMelee: 6,
  /** Dead enemies linger this long (corpse/loot readability) before removal. */
  corpseSec: 8,
  /** Players farther than this from an enemy are never considered (interest radius). */
  interestRadius: 60,
  /** Update scheduling: an idle enemy with nobody ashore within `wakeRadius` of it (nor a noise it can hear) is stepped only every `reducedEvery`th tick, with the time it skipped;
   *  it returns to every tick the moment somebody comes within `wakeRadius`, and leaves full rate only beyond `sleepRadius` (the gap is the hysteresis). Both are well outside
   *  `interestRadius` (60 m: the farthest an enemy ever notices a player), so an enemy always runs at full rate before it could detect anyone. */
  wakeRadius: 100, sleepRadius: 130, reducedEvery: 4, reducedMaxDt: 1,
  /** Ranged-enemy tolerance: target radius for shots. */
  hitRadius: 0.45,
  riposteSec: 1.5,
  /** Melee contact. The blade lands at the cut of the animation, up to ~0.4 s after the press, while the target keeps moving: so the reach gets this much slack (m),
   *  the cone widens by the angle the target's body subtends, and if nothing at all is struck the nearest enemy within reach inside `meleeAssistArc` (rad, half-angle) of the aim still takes the blow. */
  meleeReachSlack: 0.6, meleeAssistArc: Math.PI, /** A swing never sweeps a narrower cone than this (rad, full angle): an enemy that is in reach is hit, not only one dead ahead. */ meleeMinArc: 2.2,
  /** Cap intents per player per second to bound abuse. */
  maxIntentsPerSec: 12,
} as const;

/** Where a combatant is, which decides whether on-foot weapons work: `island` / `deck` fight; `helm` (steering), `post` (working
 *  a station) and `water` (swimming / diving) do not. */
export type Stance = 'island' | 'deck' | 'helm' | 'post' | 'water';
export interface CombatantView { id: string; x: number; z: number; hp: number; maxHp: number; alive: boolean; ashore: boolean; /** Absent = derived from `ashore` (island / water). */ stance?: Stance }
export const stanceOf = (c: Pick<CombatantView, 'ashore' | 'stance'>): Stance => c.stance ?? (c.ashore ? 'island' : 'water');
/** Weapons work only standing on land or walking the deck. */
export const canFight = (c: Pick<CombatantView, 'ashore' | 'stance'>): boolean => { const s = stanceOf(c); return s === 'island' || s === 'deck'; };
export interface CombatHost {
  /** Single accessor so only one place changes if the on-foot state moves out of swimmers. null = vanished. */
  getCombatant(id: string): CombatantView | null;
  combatants(): CombatantView[];
  /** Adds to the player's pending damage for the next swimmer step (which owns death/respawn). */
  damagePlayer(id: string, amount: number): void;
  itemCount(id: string, item: ItemId): number;
  /** Atomic spend. */
  spendItem(id: string, item: ItemId, qty: number): boolean;
  /** Highest unlocked tier per family (LandProgress.weaponTiers) plus persisted equipped weapon. */
  unlockedTier(id: string, family: string): number;
  /** Found (single-tier) weapons are owned by holding the item. Optional: hosts without them own none. */
  ownsFound?(id: string, weapon: WeaponId): boolean;
  equipped(id: string): WeaponId | undefined;
  setEquipped(id: string, weapon: WeaponId): void;
  /** True when the straight line between two points is blocked (walls, huts, trees). */
  occluded(a: Vec2, b: Vec2): boolean;
  /** Dry, unobstructed ground an enemy may stand on (not sea, not inside huts or trunks). */
  standable(x: number, z: number): boolean;
}

export interface BossTarget { pos(): Vec2 | null; hit(attackerId: string, damage: number): number; /** Body radius (m) of a huge boss: added to the weapon's reach / aim tolerance (default: a person-sized target). */ radius?(): number | undefined }
interface PlayerCombat { def: Defender; ws: WeaponState; states: Map<WeaponId, WeaponState>; weapon: WeaponDef; riposteLeft: number; intentWindow: number[]; hpSeen: number }
export interface EnemySpawn { id: string; archetype: EnemyArchetypeId; x: number; z: number; heading?: number; variant?: Partial<EnemyDef>; respawnSec?: number; /** Leash: enemies drop a target farther than this from their home and walk back. */ radius?: number; /** Groups enemies into an encounter for the cleared hook. */ encounterId?: string; /** While this world flag is set the enemy does not respawn after dying (Gorgath down: the cave guards stay down). */ noRespawnFlag?: string; /** Flag the encounter sets when cleared (passed through to the hook). */ flag?: string }
/** Optional callbacks so quests/progression can react without combat importing them. */
export interface CombatHooks {
  /** An enemy died; `killerId` is the last player to damage it (null: status/unknown). `participants` = every player who hurt it. */
  onKill?(killerId: string | null, archetype: EnemyArchetypeId, enemyId: string, participants: string[]): void;
  /** The last living enemy of an encounter died. */
  onEncounterCleared?(participants: string[], encounterId: string, flag: string | undefined): void;
}
interface Enemy { roam: { to: Vec2 | null; wait: number }; participants: Set<string>; id: string; def: EnemyDef; ai: EnemyAi; self: Defender; spawn: EnemySpawn; deadFor: number; lastAttacker: string | null; windupLeft: number; target: string | null; /** Seconds left of a spawn hold: inert and unhittable (a boss entrance). */ hold?: number; /** Which way it last went round an obstacle (-1 / 1), so it keeps rounding it the same way. */ avoidSide?: -1 | 1; /** Update scheduling (see CombatSystem.fullRate). */ sched?: { acc: number; reduced: boolean; phase: number } }

const freshState = (w: WeaponDef): WeaponState => newWeaponState(w);
const deny = (seq: number, reason: DenyReason): CombatResult => ({ t: 'combat_result', seq, ok: false, reason });
const starter: WeaponId = 'cutlass_t1';

/** An enemy's body radius in metres: the archetype's own, else a humanoid's shoulder width scaled by its size. */
const bodyRadiusOf = (def: { bodyRadius?: number; kit: { scale: number } }): number => def.bodyRadius ?? 0.45 * Math.max(0.8, def.kit.scale);

export class CombatSystem {
  /** Optional non-enemy target (the island boss): combat resolves reach/arc/occlusion, the owner applies the damage. */
  bossTarget: BossTarget | null = null;
  /** More bosses (Whisper Steps' Empress): each is resolved exactly like `bossTarget`; a ranged shot takes the nearest one. */
  bossTargets: BossTarget[] = [];
  /** Optional world-flag lookup (island-mod wires LandStore's world flags): gates `EnemySpawn.noRespawnFlag`. */
  worldFlag: ((flag: string) => boolean) | null = null;
  private bosses(): { t: BossTarget; pos: Vec2 }[] {
    const out: { t: BossTarget; pos: Vec2 }[] = [];
    for (const t of this.bossTarget ? [this.bossTarget, ...this.bossTargets] : this.bossTargets) { const pos = t.pos(); if (pos) out.push({ t, pos }); }
    return out;
  }
  private players = new Map<string, PlayerCombat>();
  private enemies = new Map<string, Enemy>();
  private events: CombatEvent[] = [];
  private noises: { x: number; z: number; r: number }[] = [];
  private rng: Rng;
  /** Idle roaming has its own stream so wandering never shifts the combat dice. */
  private roamRng: Rng = makeRng(0x20a1);
  private clock = 0;
  constructor(private host: CombatHost, seed = 1, private hooks: CombatHooks = {}) { this.rng = makeRng(seed); }
  private cleared = new Set<string>();
  /** Melee swings whose blade has not landed yet: resolved at the clip's impact time, like the visible animation. */
  private strikes: { at: number; id: string; comboIndex: number; riposte: boolean; aim: number; ammo?: 'standard' | 'piercing' | 'shrapnel' }[] = [];

  // ───────── enemies ─────────
  spawn(s: EnemySpawn): void {
    const base = ENEMIES[s.archetype]; if (!base) throw new RangeError(`unknown archetype ${s.archetype}`);
    const def = { ...base, ...s.variant, id: base.id, perception: { ...base.perception, ...s.variant?.perception } };
    const ai = newEnemyAi({ x: s.x, z: s.z }, s.heading ?? 0);
    const self = newDefender({ maxHp: def.hp, armor: def.armor, poise: def.poise, shielded: def.shielded, pos: ai.pos, heading: ai.heading });
    this.enemies.set(s.id, { roam: { to: null, wait: 1 + this.roamRng() * 3 }, participants: new Set(), id: s.id, def, ai, self, spawn: s, deadFor: 0, lastAttacker: null, windupLeft: 0, target: null });
  }
  /** Remove every enemy whose id starts with `prefix`, now (no corpse, no loot, no respawn): an encounter that ended. */
  despawn(prefix: string): void { for (const id of [...this.enemies.keys()]) if (id.startsWith(prefix)) this.enemies.delete(id); }
  /** Enemies by id prefix: alive (hp > 0) and dead (corpses not yet cleared). */
  count(prefix: string): { alive: number; dead: number } {
    let alive = 0, dead = 0;
    for (const [id, e] of this.enemies) if (id.startsWith(prefix)) { if (e.self.hp > 0) alive++; else dead++; }
    return { alive, dead };
  }
  /** The living enemies within `range` of (x, z) as round bodies (radius from the archetype), for walkers to go round. */
  bodies(x: number, z: number, range: number): { x: number; z: number; r: number }[] {
    const out: { x: number; z: number; r: number }[] = [];
    for (const e of this.enemies.values()) {
      if (e.self.hp <= 0 || Math.abs(e.ai.pos.x - x) > range || Math.abs(e.ai.pos.z - z) > range) continue;
      out.push({ x: e.ai.pos.x, z: e.ai.pos.z, r: bodyRadiusOf(e.def) });
    }
    return out;
  }
  hpOf(id: string): { hp: number; maxHp: number } | null { const e = this.enemies.get(id); return e ? { hp: Math.max(0, e.self.hp), maxHp: e.def.hp } : null; }
  /** Keep an enemy inert and unhittable for `sec` seconds (an entrance). */
  hold(id: string, sec: number): void { const e = this.enemies.get(id); if (e) e.hold = Math.max(0, sec); }
  enemyCount(): number { return this.enemies.size; }
  enemy(id: string): Enemy | undefined { return this.enemies.get(id); }
  views(near?: Vec2, radius = COMBAT_SERVER.interestRadius): EnemyView[] {
    const out: EnemyView[] = [];
    for (const e of this.enemies.values()) {
      if (near && Math.hypot(e.ai.pos.x - near.x, e.ai.pos.z - near.z) > radius) continue;
      out.push({ id: e.id, archetype: e.def.id, x: e.ai.pos.x, z: e.ai.pos.z, heading: e.ai.heading, hp: Math.ceil(e.self.hp), maxHp: e.def.hp, state: e.ai.state, ...(e.ai.attack && e.ai.state === 'attack' ? { attackId: e.ai.attack.id, windup: e.ai.phase === 'windup' ? e.ai.phaseLeft : 0 } : {}) });
    }
    return out;
  }
  /** Events produced since the last drain (hits, telegraphs, deaths). */
  drain(): CombatEvent[] { const e = this.events; this.events = []; return e; }
  status(id: string): StatusEvent | null {
    const p = this.players.get(id); const c = this.host.getCombatant(id); if (!p || !c) return null;
    return { t: 'combat_state', playerId: id, hp: c.hp, stamina: Math.floor(p.def.stamina.value), weapon: p.weapon.id, guarding: p.def.guarding };
  }
  forget(id: string): void { this.players.delete(id); this.strikes = this.strikes.filter((x) => x.id !== id); }

  // ───────── player intents ─────────
  private player(id: string): PlayerCombat {
    let p = this.players.get(id);
    if (!p) {
      const eq = this.host.equipped(id); const w = (eq && WEAPONS[eq] && this.unlocked(id, WEAPONS[eq])) ? WEAPONS[eq] : WEAPONS[starter];
      p = { def: newDefender({ maxHp: 1 }), ws: freshState(w), states: new Map(), weapon: w, riposteLeft: 0, intentWindow: [], hpSeen: 0 };
      this.players.set(id, p);
    }
    return p;
  }
  private unlocked(id: string, w: WeaponDef): boolean { if (w.id === FISTS_ID) return true; return isFoundWeapon(w.id) ? !!this.host.ownsFound?.(id, w.id) : this.host.unlockedTier(id, w.family) >= w.tier; }
  /** Position + stance of a player for event interest and enemy views (deck players are not swimmers). */
  where(id: string): CombatantView | null { return this.host.getCombatant(id); }
  /** Mirror authoritative hp/pos into the Defender before resolving anything against the player. */
  private sync(id: string, p: PlayerCombat, c: CombatantView, aim?: number): void {
    p.def.maxHp = c.maxHp; p.def.hp = c.hp; p.def.pos = { x: c.x, z: c.z }; if (aim !== undefined) p.def.heading = aim;
  }

  handle(id: string, intent: CombatIntent): CombatResult {
    const c = this.host.getCombatant(id);
    if (!c) return deny(intent.seq, 'not_ashore');
    if (!c.alive) return deny(intent.seq, 'dead');
    // Choosing which weapon is equipped is allowed anywhere; swinging, guarding and reloading need a free pair of hands:
    // never at the helm, never working a station, never swimming.
    if (intent.t !== 'combat_switch' && !canFight(c)) { const st = stanceOf(c); return deny(intent.seq, st === 'helm' ? 'helm' : st === 'post' ? 'at_post' : 'swimming'); }
    const p = this.player(id);
    // rate limit
    p.intentWindow = p.intentWindow.filter((t) => this.clock - t < 1);
    if (p.intentWindow.length >= COMBAT_SERVER.maxIntentsPerSec) return deny(intent.seq, 'cooldown');
    p.intentWindow.push(this.clock);
    this.sync(id, p, c, 'aim' in intent ? intent.aim : undefined);

    switch (intent.t) {
      case 'combat_switch': {
        const w = weaponDef(intent.weapon); if (!w) return deny(intent.seq, 'unknown_weapon');
        if (!this.unlocked(id, w)) return deny(intent.seq, 'locked');
        if (w.id !== p.weapon.id) { p.states.set(p.weapon.id, p.ws); p.weapon = w; p.ws = p.states.get(w.id) ?? freshState(w); setGuard(p.def, false); if (w.id !== FISTS_ID) this.host.setEquipped(id, w.id); }
        return { t: 'combat_result', seq: intent.seq, ok: true, weapon: w.id };
      }
      case 'combat_guard': {
        if (!tryGuard(p.weapon, p.def, intent.on) && intent.on) return deny(intent.seq, p.weapon.blockStaminaCost <= 0 ? 'cannot_guard' : p.def.staggerLeft > 0 ? 'staggered' : 'stamina');
        return { t: 'combat_result', seq: intent.seq, ok: true, weapon: p.weapon.id };
      }
      case 'combat_attack': {
        if (intent.weapon !== p.weapon.id) return deny(intent.seq, weaponDef(intent.weapon) ? 'locked' : 'unknown_weapon');
        // The fallback starter weapon is only usable if it is really owned (a new player with an empty loadout is unarmed).
        if (!this.unlocked(id, p.weapon)) return deny(intent.seq, 'locked');
        const w = p.weapon;
        const r = tryAttack(p.ws, w, p.def);
        if (!r.ok) return deny(intent.seq, r.reason);
        const from = { x: c.x, z: c.z };
        this.noises.push({ ...from, r: COMBAT_SERVER.noiseMelee });
        const riposte = p.riposteLeft > 0; if (riposte) p.riposteLeft = 0;
        const impact = weaponTiming(w, r.comboIndex).impactSec;
        // The blade lands when the animation's cut does, not when the button was pressed.
        // Tell everyone nearby the swing happened (remote animation). Emitted here, after validation, never relayed from the client.
        this.events.push({ t: 'combat_swing', playerId: id, weapon: w.id, comboIndex: r.comboIndex, aim: intent.aim, x: c.x, z: c.z });
        if (impact > 0) this.strikes.push({ at: this.clock + impact, id, comboIndex: r.comboIndex, riposte, aim: intent.aim });
        else this.resolveSwing(id, p, from, intent.aim, r.comboIndex, riposte);
        return { t: 'combat_result', seq: intent.seq, ok: true, weapon: w.id };
      }
    }
  }

  private resolveSwing(id: string, p: PlayerCombat, from: Vec2, aim: number, comboIndex: number, riposte: boolean): void {
    this.meleeStrike(id, p, from, aim, weaponHit(p.weapon, from, comboIndex, { riposte }));
  }
  /** Land the swings that have reached their impact time; a swing interrupted by stagger/death/leaving land never lands. */
  private flushStrikes(): void {
    if (this.strikes.length === 0) return;
    const due = this.strikes.filter((x) => x.at <= this.clock); if (due.length === 0) return;
    this.strikes = this.strikes.filter((x) => x.at > this.clock);
    for (const st of due) {
      const p = this.players.get(st.id), c = this.host.getCombatant(st.id);
      if (!p || !c || !c.alive || !canFight(c) || p.def.staggerLeft > 0) continue;
      this.resolveSwing(st.id, p, { x: c.x, z: c.z }, st.aim, st.comboIndex, st.riposte);
    }
  }
  private hitEnemy(attackerId: string, e: Enemy, hit: HitInput, w: WeaponDef): void {
    if (e.self.hp <= 0) return;
    const r = resolveHit(e.self, hit, this.rng);
    if (!r.hit) return;
    e.lastAttacker = attackerId; e.participants.add(attackerId);
    if (r.hit && !r.blocked && w.status) applyStatus(e.self.statuses, w);
    this.events.push({ t: 'combat_hit', attackerId, targetId: e.id, targetKind: 'enemy', damage: round1(r.damage), crit: r.crit, blocked: r.blocked, parried: r.parried, guardBroken: r.guardBroken, staggered: r.staggered, knockback: r.knockback, killed: r.killed, weapon: w.id });
    if (r.knockback > 0 && !r.blocked && e.self.hp > 0) { const a = bearing(hit.from, e.ai.pos); e.ai.pos.x += Math.sin(a) * Math.min(r.knockback, 4); e.ai.pos.z += Math.cos(a) * Math.min(r.knockback, 4); }
    if (e.ai.state === 'idle' || e.ai.state === 'investigate') { e.ai.lastKnown = { x: hit.from.x, z: hit.from.z }; e.ai.state = 'alert'; e.ai.timer = 0; }
  }
  /** Does a swing from `from` along `aim` reach a body of `radius` at `at`? Reach has slack for movement during the wind-up; the cone counts the body's own width. */
  private swingReaches(w: WeaponDef, from: Vec2, aim: number, at: Vec2, radius: number): boolean {
    const d = Math.hypot(at.x - from.x, at.z - from.z);
    if (d > w.reach + radius + COMBAT_SERVER.meleeReachSlack) return false;
    const off = Math.abs(wrap(bearing(from, at) - aim));
    return off <= Math.max(w.arc, COMBAT_SERVER.meleeMinArc) / 2 + Math.atan2(radius, Math.max(d, 0.5));
  }
  private meleeStrike(id: string, p: PlayerCombat, from: Vec2, aim: number, hit: HitInput): void {
    let struck = false;
    for (const e of this.enemies.values()) {
      if (e.self.hp <= 0 || e.hold) continue;
      if (!this.swingReaches(p.weapon, from, aim, e.ai.pos, e.def.bodyRadius ?? 0.4) || this.host.occluded(from, e.ai.pos)) continue;
      this.hitEnemy(id, e, hit, p.weapon); struck = true;
    }
    for (const b of this.bosses()) if (this.swingReaches(p.weapon, from, aim, b.pos, b.t.radius?.() ?? 0.4) && !this.host.occluded(from, b.pos)) { b.t.hit(id, hit.damage); struck = true; }
    if (struck) return;
    // Nothing in the cone: a target that is in reach but slipped sideways during the swing still takes it (the nearest one).
    let best: Enemy | null = null, bestD = Infinity;
    for (const e of this.enemies.values()) {
      if (e.self.hp <= 0 || e.hold) continue;
      const r = e.def.bodyRadius ?? 0.4, d = Math.hypot(e.ai.pos.x - from.x, e.ai.pos.z - from.z);
      if (d > p.weapon.reach + r + COMBAT_SERVER.meleeReachSlack || d >= bestD) continue;
      if (Math.abs(wrap(bearing(from, e.ai.pos) - aim)) > COMBAT_SERVER.meleeAssistArc || this.host.occluded(from, e.ai.pos)) continue;
      best = e; bestD = d;
    }
    if (best) this.hitEnemy(id, best, hit, p.weapon);
  }
  // ───────── tick ─────────
  step(dt: number): CombatEvent[] {
    if (!(dt >= 0) || !Number.isFinite(dt)) throw new RangeError('dt must be finite and nonnegative');
    this.clock += dt;
    const all = this.host.combatants().filter((c) => c.alive && c.ashore);
    // players: timers, hp sync, parry/riposte decay
    for (const [id, p] of [...this.players]) {
      const c = this.host.getCombatant(id);
      if (!c) { this.players.delete(id); continue; }
      this.sync(id, p, c);
      stepDefender(p.def, dt); stepWeapon(p.ws, p.weapon, dt);
      p.riposteLeft = Math.max(0, p.riposteLeft - dt);
      if (!c.alive || !canFight(c)) { setGuard(p.def, false); }
    }
    this.flushStrikes();
    const noises = this.noises; this.noises = [];
    this.tick++;
    const st = this.stats; st.ticks++; st.lastFull = 0; st.lastReduced = 0; st.lastSkipped = 0;
    for (const e of [...this.enemies.values()]) {
      const s = e.sched ??= { acc: 0, reduced: false, phase: this.nextPhase++ };
      if (this.fullRate(e, s, all, noises)) { s.acc = 0; st.lastFull++; this.stepOne(e, dt, all, noises); continue; }
      // Idle and unobserved: step it a quarter as often with the time it missed (its idle drift is the only thing that changes).
      s.acc += dt;
      if ((this.tick + s.phase) % COMBAT_SERVER.reducedEvery !== 0) { st.lastSkipped++; continue; }
      const eff = Math.min(COMBAT_SERVER.reducedMaxDt, s.acc); s.acc = 0; st.lastReduced++;
      this.stepOne(e, eff, all, noises);
    }
    st.full += st.lastFull; st.reduced += st.lastReduced; st.skipped += st.lastSkipped;
    return this.drain();
  }

  private tick = 0;
  private nextPhase = 0;
  /** Enemy updates by simulation tier since start (full-rate steps, reduced-rate steps, skipped ticks) and the same for the last tick. */
  readonly stats = { ticks: 0, full: 0, reduced: 0, skipped: 0, lastFull: 0, lastReduced: 0, lastSkipped: 0 };
  /**
   * True when this enemy must be stepped every tick: anything but a calm idle one, a player ashore (or a noise it could hear) near it. Sets `s.reduced`.
   * Hysteresis: it wakes inside `wakeRadius` and only sleeps beyond `sleepRadius`.
   */
  private fullRate(e: Enemy, s: NonNullable<Enemy['sched']>, all: CombatantView[], noises: { x: number; z: number; r: number }[]): boolean {
    if (e.self.hp <= 0 || e.hold || e.target || e.ai.state !== 'idle' || e.ai.attack) { s.reduced = false; return true; }
    const r = s.reduced ? COMBAT_SERVER.wakeRadius : COMBAT_SERVER.sleepRadius, r2 = r * r;
    for (const c of all) { const dx = c.x - e.ai.pos.x, dz = c.z - e.ai.pos.z; if (dx * dx + dz * dz < r2) { s.reduced = false; return true; } }
    for (const n of noises) if (Math.hypot(n.x - e.ai.pos.x, n.z - e.ai.pos.z) <= Math.min(n.r, e.def.perception.hearRange * 1.5)) { s.reduced = false; return true; }
    s.reduced = true; return false;
  }

  private stepOne(e: Enemy, dt: number, all: CombatantView[], noises: { x: number; z: number; r: number }[]): void {
    if (e.self.hp <= 0) {
      if (e.ai.state !== 'dead') {
        stepEnemy(e.ai, e.def, e.self, dt, { target: null, occluded: false, noises: [] }, this.rng);
        this.events.push({ t: 'combat_enemy_died', enemyId: e.id, archetype: e.def.id, lootTable: e.def.lootTable, x: e.ai.pos.x, z: e.ai.pos.z, killerId: e.lastAttacker });
        this.afterDeath(e);
      }
      e.deadFor += dt;
      if (e.deadFor >= (e.spawn.respawnSec ?? COMBAT_SERVER.corpseSec)) {
        this.enemies.delete(e.id);
        if (e.spawn.respawnSec && !(e.spawn.noRespawnFlag && this.worldFlag?.(e.spawn.noRespawnFlag))) this.spawn(e.spawn);
      }
      return;
    }
    if (e.hold) { e.hold = Math.max(0, e.hold - dt); if (e.hold <= 0) e.hold = undefined; return; }
    stepDefender(e.self, dt);
    // nearest valid target (alive, ashore, tolerates players vanishing: getCombatant may return null)
    let tgt: CombatantView | null = null, td = Infinity;
    const leash = e.spawn.radius;
    for (const c of all) {
      const d = Math.hypot(c.x - e.ai.pos.x, c.z - e.ai.pos.z);
      // Encounter leash: a target kited beyond the encounter's radius from home is dropped.
      if (leash !== undefined && Math.hypot(c.x - e.ai.home.x, c.z - e.ai.home.z) > leash) continue;
      if (d < td && d <= COMBAT_SERVER.interestRadius) { tgt = c; td = d; }
    }
    if (leash !== undefined && !tgt && Math.hypot(e.ai.pos.x - e.ai.home.x, e.ai.pos.z - e.ai.home.z) > leash * (e.def.pursue ? 1 : 1.2) && ['approach', 'reposition', 'alert', 'investigate', 'block', 'retreat'].includes(e.ai.state)) { e.ai.state = 'return'; e.ai.timer = 0; e.ai.lastKnown = null; setGuard(e.self, false); }
    const prev = { x: e.ai.pos.x, z: e.ai.pos.z };
    const occluded = tgt ? this.host.occluded(e.ai.pos, tgt) : false;
    const heard = noises.filter((n) => Math.hypot(n.x - e.ai.pos.x, n.z - e.ai.pos.z) <= Math.min(n.r, e.def.perception.hearRange * 1.5)).map((n) => ({ x: n.x, z: n.z }));
    const ev = stepEnemy(e.ai, e.def, e.self, dt, { target: tgt ? { x: tgt.x, z: tgt.z } : null, occluded, noises: heard }, this.rng);
    if (e.def.wander && e.ai.state === 'idle' && !ev.startedAttack) this.roam(e, dt);
    this.keepOnGround(e, prev);
    this.keepApart(e, all);
    e.target = tgt?.id ?? null;
    if (ev.calledAllies) this.alertAllies(e, ev.calledAllies);
    if (ev.startedAttack) this.events.push({ t: 'combat_telegraph', enemyId: e.id, attackId: ev.startedAttack.id, kind: ev.startedAttack.kind, windupSec: ev.startedAttack.windupSec, reach: ev.startedAttack.reach, halfArc: ev.startedAttack.halfArc });
    if (ev.strike) this.enemyStrike(e, ev.strike, all);
  }
  /** Idle roaming for enemies with `def.wander`: drift to a random standable spot near home, pause, repeat. Never leaves the leash. */
  private roam(e: Enemy, dt: number): void {
    const r = e.roam, ai = e.ai;
    if (r.wait > 0) { r.wait -= dt; return; }
    if (!r.to) {
      const a = this.roamRng() * Math.PI * 2, d = (0.35 + 0.65 * this.roamRng()) * e.def.wander!;
      const to = { x: ai.home.x + Math.sin(a) * d, z: ai.home.z + Math.cos(a) * d };
      if (!this.host.standable(to.x, to.z) || this.host.occluded(ai.pos, to)) { r.wait = 0.5; return; }
      r.to = to;
    }
    const dx = r.to.x - ai.pos.x, dz = r.to.z - ai.pos.z, dist = Math.hypot(dx, dz);
    if (dist < 0.4) { r.to = null; r.wait = 2 + this.roamRng() * 4; return; }
    const step = Math.min(dist, e.def.moveSpeed * 0.6 * dt);
    ai.pos.x += (dx / dist) * step; ai.pos.z += (dz / dist) * step;
    const want = Math.atan2(dx, dz); let dh = want - ai.heading; dh = Math.atan2(Math.sin(dh), Math.cos(dh));
    ai.heading += Math.max(-3 * dt, Math.min(3 * dt, dh));
  }
  private afterDeath(e: Enemy): void {
    const who = [...e.participants];
    this.hooks.onKill?.(e.lastAttacker, e.def.id, e.id, who);
    const enc = e.spawn.encounterId;
    if (!enc || this.cleared.has(enc)) return;
    for (const o of this.enemies.values()) if (o !== e && o.spawn.encounterId === enc && o.self.hp > 0) return;
    // Everyone who helped with any enemy of this encounter shares the credit.
    const all = new Set<string>(who);
    for (const o of this.enemies.values()) if (o.spawn.encounterId === enc) for (const p of o.participants) all.add(p);
    this.cleared.add(enc);
    this.hooks.onEncounterCleared?.([...all], enc, e.spawn.flag);
  }
  /** Re-arm an encounter (e.g. after a world reset) so it can be cleared again. */
  resetEncounter(encounterId: string): void { this.cleared.delete(encounterId); }
  /** Encounter ids already cleared this session (the persisted truth is the world flag). */
  clearedEncounters(): string[] { return [...this.cleared]; }
  /** Enemies never walk into the sea or through huts/trunks: slide along an axis, else stay put. Already-bad ground is left alone. */
  private keepOnGround(e: Enemy, prev: Vec2): void {
    const p = e.ai.pos;
    if (p.x === prev.x && p.z === prev.z) return;
    if (this.host.standable(p.x, p.z) || !this.host.standable(prev.x, prev.z)) return;
    // Blocked by a trunk, hut or cliff: slide along it if one axis is free, else go round it (the nearest clear heading towards where it was heading), never stand pressed against it.
    if (this.host.standable(p.x, prev.z)) { p.z = prev.z; return; }
    if (this.host.standable(prev.x, p.z)) { p.x = prev.x; return; }
    const moved = Math.hypot(p.x - prev.x, p.z - prev.z);
    const s = steerAround(prev.x, prev.z, prev.x + (p.x - prev.x) * 8, prev.z + (p.z - prev.z) * 8, { radius: Math.min(0.8, bodyRadiusOf(e.def)), look: 3, side: e.avoidSide ?? 0 });
    e.avoidSide = s.side || e.avoidSide;
    const nx = prev.x + s.dx * moved, nz = prev.z + s.dz * moved;
    if (!s.boxed && this.host.standable(nx, nz)) { p.x = nx; p.z = nz; } else { p.x = prev.x; p.z = prev.z; }
  }
  /** Bodies are solid: an enemy is pushed out of other living enemies and out of the players on foot, so they never stand inside one another or inside you (only onto ground it may stand on). */
  private keepApart(e: Enemy, all: CombatantView[]): void {
    if (e.self.hp <= 0) return;
    const p = e.ai.pos, r = bodyRadiusOf(e.def);
    let px = p.x, pz = p.z;
    const push = (ox: number, oz: number, or: number): void => {
      const dx = px - ox, dz = pz - oz, min = (r + or) * 0.85, d2 = dx * dx + dz * dz;
      if (d2 >= min * min) return;
      const d = Math.sqrt(d2), ux = d > 1e-4 ? dx / d : Math.sin(e.ai.heading + Math.PI), uz = d > 1e-4 ? dz / d : Math.cos(e.ai.heading + Math.PI), k = min - d;
      px += ux * k * 0.5; pz += uz * k * 0.5;      // half each tick: gentle, no popping
    };
    for (const o of this.enemies.values()) { if (o === e || o.self.hp <= 0) continue; if (Math.abs(o.ai.pos.x - px) > 4 || Math.abs(o.ai.pos.z - pz) > 4) continue; push(o.ai.pos.x, o.ai.pos.z, bodyRadiusOf(o.def)); }
    for (const c of all) { if (Math.abs(c.x - px) > 3 || Math.abs(c.z - pz) > 3) continue; push(c.x, c.z, 0.5); }
    if ((px !== p.x || pz !== p.z) && this.host.standable(px, pz)) { p.x = px; p.z = pz; }
  }
  private alertAllies(src: Enemy, at: Vec2): void {
    for (const o of this.enemies.values()) {
      if (o === src || o.self.hp <= 0 || o.ai.state !== 'idle') continue;
      if (Math.hypot(o.ai.pos.x - at.x, o.ai.pos.z - at.z) <= src.def.callRadius) { o.ai.lastKnown = { ...at }; o.ai.state = 'investigate'; o.ai.timer = 0; }
    }
  }
  private enemyStrike(e: Enemy, a: NonNullable<ReturnType<typeof stepEnemy>['strike']>, all: CombatantView[]): void {
    for (const c of all) {
      if (!inEnemyAttack(a, e.ai.pos, e.ai.heading, { x: c.x, z: c.z }, COMBAT_SERVER.hitRadius)) continue;
      const p = this.player(c.id); this.sync(c.id, p, c);
      const hit: HitInput = { damage: a.damage, staggerPower: a.staggerPower, knockback: a.knockback, armorPierce: 0, critChance: 0, critMult: 1, flankMult: 1, unawareMult: 1, parryable: a.parryable, from: { ...e.ai.pos } };
      const w = p.weapon;
      const r = resolveHit(p.def, hit, this.rng, w.blockStaminaCost || 12, w.parryWindowSec);
      if (!r.hit) continue;
      // ENEMY_DAMAGE_SCALE (rules.ts): the testing-phase dial on everything an enemy deals; boss strikes are scaled in IslandMod's host.damage.
      const dmg = scaleEnemyDamage(r.damage * COMBAT_SERVER.playerDamageScale);
      if (dmg > 0) this.host.damagePlayer(c.id, dmg);
      if (r.parried) { parryStagger(e.self); e.ai.attack = null; p.riposteLeft = COMBAT_SERVER.riposteSec; }
      this.events.push({ t: 'combat_hit', attackerId: e.id, targetId: c.id, targetKind: 'player', damage: round1(dmg), crit: false, blocked: r.blocked, parried: r.parried, guardBroken: r.guardBroken, staggered: r.staggered, knockback: r.knockback, killed: false, attackId: a.id });
    }
  }
}
const round1 = (n: number) => Math.round(n * 10) / 10;
const wrap = (a: number) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

// ───────── adapter onto the existing swimmer state (integration owner wires the call site) ─────────
import type { World } from './world/world.js';
import { presencePos } from './world/deck.js';
import { fightDamage, fightStandable, fightView, fightingPlayers } from './world/boardfight.js';
/** The slice of LandStore / LandProgress this system needs. */
export interface LandLike {
  itemCount(playerId: string, item: ItemId): number;
  spend(playerId: string, cost: { item: ItemId; qty: number }[]): boolean;
  progress(playerId: string): { weaponTiers: Partial<Record<string, number>>; equipped?: WeaponId; items?: Record<string, number> };
}
/** Ashore players are swimmers today; swap this one function if on-foot state moves. */
/** Default terrain: dry island ground clear of buildings and trunks; sight lines blocked by the same structures. */
export const islandTerrain = {
  standable: (x: number, z: number): boolean => !!landAt(x, z) && !blockedAt(x, z, 0.45),
  /** Same samples as before (every 0.75 m, radius 0.05), answered through the island's obstacle grid (shared settlements.ts segmentBlocked; equivalence is tested). */
  occluded: (a: Vec2, b: Vec2): boolean => segmentBlocked(a.x, a.z, b.x, b.z, 0.05, 0.75),
};
/** A player who is aboard (not a swimmer): helm, a station post, or walking the deck. World position = ship pose + deck offset. */
function aboardView(world: World, id: string): CombatantView | null {
  const ship = world.shipOfPlayer(id); if (!ship) return null;
  const crew = ship.crew.find(c => c.playerId === id); if (!crew) return null;
  const pres = world.deck.get(id);
  const walking = pres?.atPost === false;
  const stance: Stance = walking ? 'deck' : crew.station === 'helm' ? 'helm' : 'post';
  // Ship-local (+X port, +Z bow) to world, rotated by the heading.
  const p = pres ? presencePos(pres, world.lastNow) : { x: 0, z: 0 };
  const sin = Math.sin(ship.heading), cos = Math.cos(ship.heading);
  return { id, x: ship.x + p.x * cos + p.z * sin, z: ship.z - p.x * sin + p.z * cos, hp: 30, maxHp: 30, alive: !ship.sinking, ashore: false, stance };
}
export function worldCombatHost(world: World, land: LandLike, terrain: { standable(x: number, z: number): boolean; occluded(a: Vec2, b: Vec2): boolean } = islandTerrain): CombatHost {
  const view = (id: string): CombatantView | null => {
    const sw = world.swimmers.get(id);
    if (sw) return { id, x: sw.state.x, z: sw.state.z, hp: sw.state.hp, maxHp: 30, alive: sw.state.phase !== 'dead' && sw.state.hp > 0 && sw.respawnIn <= 0, ashore: !!sw.ashore, stance: sw.ashore ? 'island' : 'water' };
    return fightView(world, id) ?? aboardView(world, id);   // on an enemy deck in a boarding fight (world/boardfight.ts), else aboard your own ship
  };
  return {
    getCombatant: view,
    combatants: () => [...world.swimmers.keys(), ...fightingPlayers(world)].map(view).filter((v): v is CombatantView => !!v),   // swimmers, and players fighting on a boarded deck: enemies otherwise never target the deck
    damagePlayer: (id, amount) => { if (fightDamage(world, id, amount)) return; const sw = world.swimmers.get(id); if (sw && amount > 0) { sw.pendingDamage += amount; sw.lastHit = 'other'; } },
    itemCount: (id, item) => land.itemCount(id, item),
    spendItem: (id, item, qty) => land.spend(id, [{ item, qty }]),
    // Ownership = the recorded tier, or the best `${family}_t${n}` weapon item the player holds (wreck loot grants items).
    unlockedTier: (id, family) => {
      const p = land.progress(id); let best = p.weaponTiers[family] ?? 0;
      for (let t = 4; t > best; t--) if ((p.items?.[`${family}_t${t}`] ?? 0) > 0) { best = t; break; }
      return best;
    },
    ownsFound: (id, w) => (land.progress(id).items?.[w] ?? 0) > 0,
    equipped: (id) => land.progress(id).equipped,
    setEquipped: (id, w) => { land.progress(id).equipped = w; },
    occluded: terrain.occluded, standable: (x, z) => terrain.standable(x, z) || fightStandable(world, x, z),
  };
}

/** Structural slice of saltborn Encounter (shared/src/saltborn/zones.ts) so any island layout can feed combat. */
export interface EncounterLike { id: string; flag: string; x?: number; z?: number; radius?: number; spawns: readonly { archetype: EnemyArchetypeId; x: number; z: number }[] }
/**
 * Spawn every enemy of each encounter whose world flag is not already set (the persisted truth that it was cleared).
 * Ids are `${encounterId}:${i}`; enemies face the encounter's centre so they do not start with their backs turned.
 * Returns the number of enemies spawned.
 */
export function spawnEncounters(sys: CombatSystem, encounters: readonly EncounterLike[], isCleared: (flag: string) => boolean = () => false): number {
  let n = 0;
  for (const e of encounters) {
    if (isCleared(e.flag)) continue;
    e.spawns.forEach((s, i) => {
      const heading = e.x !== undefined && e.z !== undefined && (s.x !== e.x || s.z !== e.z) ? Math.atan2(e.x - s.x, e.z - s.z) : 0;
      sys.spawn({ id: `${e.id}:${i}`, archetype: s.archetype, x: s.x, z: s.z, heading, encounterId: e.id, flag: e.flag, radius: e.radius }); n++;
    });
  }
  return n;
}
