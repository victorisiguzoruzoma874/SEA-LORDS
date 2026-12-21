// Renders server-authoritative enemies as procedural characters and animates them from snapshots + combat events.
// One SkinnedMesh draw call per enemy (+1 for the held prop), nothing new in the graphics budget; far enemies drop to
// the existing figure LOD. The server decides everything; this only smooths positions and picks clips.
import * as THREE from 'three';
import { ENEMIES, type CombatEvent, type EnemyView, type HitEvent } from '@ahoy/shared';
import { createCharacter, type Character, type CombatProp, type Pose } from './characters';
import { createPaladinCharacter, preloadPaladin } from './characters/model-character';
import { canLoadWorldModels } from './model-library';
import { NpcLoco } from './characters/npc-loco';
import { AnimalFigure, type AnimalKind } from './animal-figure';
import { WraithFigure } from './wraith-figure';
import { CrocFigure } from './croc-figure';
import { KillerCrocFigure } from './killer-croc-figure';
import { PrimateFigure, isGuardId, isPrimateArchetype } from './primate-figure';
import { WolfFigure, type WolfVariant } from './wolf-figure';
import { TigerFigure } from './tiger-figure';
import { DustFx } from './hushwater-fx';
import { shakeFalloff } from './hushwater-fight';
import { PALADIN_ARCHETYPES, CAPTAIN_ACCENT, CREW_ACCENT, enemyAttackClipFor, enemyLook, isBoardingEnemyId, kitProp, reactionClip, type Clip } from './combat-anim';
import { BloodFx } from './blood-fx';
import { MaterialFlash } from './hit-flash';
import { GaitFilter, anticipation, animDue, animStride, followThrough, staggerLean } from './anim-blend';
import { bloodKind, dropletCount, isHeavy, isSuccessfulHit, staggerCurve, staggerForce, staggerPlan, type StaggerPlan } from './hit-fx-plan';
import type { Quality } from '../state/store';

/**
 * Ground height for enemies standing on something that is not terrain: a boarded ship's deck. Asked first for boarding-fight enemies (ids start with `bf:`);
 * a number is used as the standing height, null falls back to the terrain. Set (or cleared with null) by whoever stages the fight.
 */
type GroundOverride = (x: number, z: number, id: string) => number | null;
let groundOverride: GroundOverride | null = null;
export function setEnemyGroundOverride(fn: GroundOverride | null): void { groundOverride = fn; }

/** The captain of a boarded ship holds still and unhittable for this long after he appears (the server's entrance hold); he taunts through it. */
export const CAPTAIN_ENTRANCE_SEC = 3;
const CAPTAIN_TINT = 0xc2504a, CAPTAIN_GLOW = 0.14;

/** Pose to hold per AI state (clips from events layer on top). */
export function poseForState(s: EnemyView['state'], moving: boolean, fast: boolean): Pose {
  switch (s) {
    case 'idle': return moving ? 'walk' : 'idle';
    case 'alert': return 'guard';
    case 'approach': case 'reposition': case 'retreat': return moving ? (fast ? 'run' : 'walk') : 'guard';
    case 'investigate': case 'return': return moving ? 'walk' : 'idle';
    case 'block': return 'guard';
    case 'attack': return 'guard';
    case 'stagger': return 'stagger';
    case 'dead': return 'fall';
  }
}

/** The Hushwater crocodiles (croc-figure.ts, killer-croc-figure.ts) are told the AI state each frame and the attack id + wind-up on a telegraph. */
type Driven = { drive(d: { state: EnemyView['state']; vel: number; groundY: number; attackId?: string; windup?: number }): void; telegraph(id: string, windup: number): void };
interface Entry { loco?: NpcLoco; id: string; ch: Character; target: THREE.Vector3; heading: number; view: EnemyView; scale: number; flash: number; dying: boolean; vel: number;
  /** Visual stagger after a hit: seconds elapsed, the plan, the horizontal direction away from the attacker. Offset last applied to the root, to subtract before the next position lerp. */
  knock: { age: number; plan: StaggerPlan; dx: number; dz: number } | null; off: { x: number; z: number }; matFlash: MaterialFlash | null; heavy: boolean;
  /** Smoothed ground speed and the walk / run decision with hysteresis (the raw measure is noisy and flickered between clips). */
  gait: GaitFilter;
  /** An attack's wind-up as the viewer saw it: seconds in total and since the telegraph, whether the server's countdown has been seen, whether the blow has landed, and time since. */
  wind: { total: number; t: number; seen: boolean; struck: boolean; age: number } | null;
  /** Animation level of detail: humanoids only, a stable frame slot, and the time banked while a far figure skipped frames. */
  lod: boolean; animal: boolean; slot: number; acc: number;
  /** Boarding fight: when this enemy was first seen (view clock), whether it is the boss still in its entrance, and its boss ring. */
  seenAt: number; boss: boolean; intro: boolean; ring: THREE.Mesh | null }

export class EnemyViews {
  readonly group = new THREE.Group();
  private entries = new Map<string, Entry>();
  private clock = 0;
  /** Standing height at (x, z) for enemy `id`: the deck override for boarding-fight ids, otherwise the terrain. */
  private gy(id: string, x: number, z: number): number {
    if (groundOverride && isBoardingEnemyId(id)) { const h = groundOverride(x, z, id); if (typeof h === 'number' && Number.isFinite(h)) return h; }
    return this.groundY(x, z);
  }
  private bloodId = '';
  /** Heavy blows (Killer Croc slams, footsteps) ask the camera for a shake: amplitude 0..1 and where it happened (the host attenuates by distance). */
  onShake?: (amp: number, x: number, z: number) => void;
  /** The viewer's position (the Killer Croc rig picks its LOD from the distance); set by the combat client. */
  viewer?: () => { x: number; z: number } | null;
  /** Where an attacker stands (x, z), so blood and the stagger go away from them; set by the combat client. Falls back to away from the enemy's facing. */
  attackerPos?: (id: string) => { x: number; z: number } | null;
  private blood: BloodFx | null = null;
  private hits = 0;
  private bloodFx = (): BloodFx => { if (!this.blood) { this.blood = new BloodFx(this.quality === 'low' ? 48 : 112, (x, z) => this.gy(this.bloodId, x, z)); this.group.add(this.blood.group); } return this.blood; };
  private dust: DustFx | null = null;
  /** Dust, chips and rings for the guards' blows; created on first use. */
  private dustFx = (): DustFx => { if (!this.dust) { this.dust = new DustFx(this.quality === 'low' ? 32 : 72, 4); this.group.add(this.dust.group); } return this.dust; };
  /** Terrain height under (x, z); islands are not flat. */
  constructor(private quality: Quality, private groundY: (x: number, z: number) => number = () => 0) { this.group.name = 'enemies'; if (canLoadWorldModels()) { preloadPaladin(); }
    // Blood and dust are built now, not at the first blow: their particle shaders then compile with the rest of the scene (shader-warmup.ts) instead of stalling the frame of the first hit.
    this.bloodFx(); this.dustFx(); }

  count(): number { return this.entries.size; }
  has(id: string): boolean { return this.entries.has(id); }
  /** Reconcile with the latest interest-range snapshot. */
  sync(views: readonly EnemyView[]): void {
    const seen = new Set<string>();
    for (const v of views) {
      seen.add(v.id);
      let e = this.entries.get(v.id);
      if (!e) e = this.spawn(v);
      e.view = v;
      e.target.set(v.x, this.gy(v.id, v.x, v.z), v.z); e.heading = v.heading;
      if (v.state === 'dead' && !e.dying) { e.dying = true; e.ch.play('fall', 1.1, true); }
      else if (v.state !== 'dead' && e.dying) { e.dying = false; e.ch.stopPlay(); } // respawned under the same id
    }
    for (const [id, e] of this.entries) if (!seen.has(id)) this.remove(id, e);
  }
  private spawn(v: EnemyView): Entry {
    const def = ENEMIES[v.archetype];
    // Wildlife is drawn as the animal; everyone else as a procedural humanoid. AnimalFigure implements the slice of Character used here.
    const seed = v.id.length * 31 + v.id.charCodeAt(v.id.length - 1);
    const animal = def.kit.animal as string | undefined;
    const primate = isPrimateArchetype(v.archetype);
    const wolf = animal === 'wolf';
    const tiger = animal === 'tiger';
    const selfScaled = animal === 'killer_croc' || primate || wolf || tiger;
    const ch = animal === 'wraith' ? new WraithFigure(this.quality, seed) as unknown as Character
      : animal === 'croc' ? new CrocFigure(seed, this.quality) as unknown as Character
      : animal === 'killer_croc' ? new KillerCrocFigure(def.kit.scale, this.quality, { fx: this.dustFx, shake: (a, x, z) => this.onShake?.(a, x, z), viewer: () => this.viewer?.() ?? null }) as unknown as Character
      : primate ? new PrimateFigure(v.archetype as 'chimp' | 'gorilla' | 'silverback', seed, { ground: this.groundY, fx: this.dustFx, shake: (a, x, z) => this.onShake?.(a, x, z), viewer: () => this.viewer?.() ?? null }, this.quality, isGuardId(v.id)) as unknown as Character
      : wolf ? new WolfFigure((def.kit.variant ?? 'alpha') as WolfVariant, seed, this.quality, { shake: (a, x, z) => this.onShake?.(a, x, z) }) as unknown as Character
      : tiger ? new TigerFigure(seed, this.quality) as unknown as Character
      : def.kit.animal ? new AnimalFigure(animal as AnimalKind, seed) as unknown as Character
      : v.archetype === 'ship_captain' ? this.makeCaptain(v, def)
      : (PALADIN_ARCHETYPES.has(v.archetype) ? createPaladinCharacter : createCharacter)({ look: enemyLook(v.id, def.kit, PALADIN_ARCHETYPES.has(v.archetype) ? CREW_ACCENT : undefined), role: 'npc_sailor', owner: 'npc', quality: this.quality, mocapCombat: true });
    ch.setWeapon((v.archetype === 'boarder_brute' ? 'rammer' : kitProp(def.kit)) as CombatProp);   // the brute swings the ship's long rammer as his maul
    ch.root.scale.setScalar(selfScaled ? 1 : def.kit.scale);
    ch.root.position.set(v.x, this.gy(v.id, v.x, v.z), v.z); ch.root.rotation.y = v.heading;
    this.group.add(ch.root);
    const e: Entry = { id: v.id, ch, target: new THREE.Vector3(v.x, ch.root.position.y, v.z), heading: v.heading, view: v, scale: selfScaled ? 1 : def.kit.scale, flash: 0, dying: false, vel: 0, gait: new GaitFilter(), wind: null, lod: true, animal: !!def.kit.animal, slot: slotOf(v.id), acc: 0, knock: null, off: { x: 0, z: 0 }, matFlash: null, heavy: isHeavy(v.archetype, def.kit.scale), seenAt: this.clock, boss: v.archetype === 'ship_captain', intro: false, ring: null };
    ch.root.rotation.order = 'YXZ';   // a lean back (rotation.x) turns about the body's own left-right axis, whatever its heading
    this.entries.set(v.id, e);
    if (e.boss && v.state !== 'dead') this.startEntrance(e);
    return e;
  }
  /** The enemy captain of a boarded ship: the Paladin (real combo / spin / kick / leap clips) under a dark-red tint; where models cannot load, the Axe Captain rig in a dark-red coat, a tricorn and gold trim. */
  private makeCaptain(v: EnemyView, def: (typeof ENEMIES)[string]): Character {
    const opts = { look: enemyLook(v.id, def.kit, CAPTAIN_ACCENT), role: 'captain' as const, owner: 'tide_reavers' as const, quality: this.quality, mocapCombat: true };
    const ch = canLoadWorldModels() ? createPaladinCharacter(opts) : createCharacter(opts);
    (ch as unknown as { setTint?(c: number | null, glow?: number): void }).setTint?.(CAPTAIN_TINT, CAPTAIN_GLOW);
    return ch;
  }
  /** The captain steps onto the deck: he taunts through the server's hold (he is idle and unhittable then), grows in, and a ring of dust and embers marks him as the boss. */
  private startEntrance(e: Entry): void {
    const v = e.view;
    // Only a captain seen in his hold: one that is already fighting (we arrived late) just stands there as he is.
    if (v.state === 'idle') {
      e.intro = true;
      e.ch.play('axeTaunt', CAPTAIN_ENTRANCE_SEC - 0.2);
      const y = e.ch.root.position.y;
      this.dustFx().ring(v.x, y + 0.05, v.z, 0.6, 3.6, 0.9, 0xc9a35a, 0.6);
      this.dustFx().puff(v.x, y + 0.1, v.z, { count: 10, spread: 1.6, up: 0.6, size: 1.1, grow: 1.4, life: 1.1, color: 0xcdbfa4, opacity: 0.5 }, 3.1);
      this.dustFx().embers(v.x, y + 0.2, v.z, 8, 7, 0xff5a30);
    }
    const mat = new THREE.MeshBasicMaterial({ color: 0xb02a22, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.92, 32), mat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.04; ring.name = 'boss-ring'; ring.renderOrder = 2;
    e.ch.root.add(ring); e.ring = ring;
  }
  private remove(id: string, e: Entry): void {
    if (e.ring) { e.ring.geometry.dispose(); (e.ring.material as THREE.Material).dispose(); e.ring = null; }
    this.group.remove(e.ch.root); e.matFlash?.dispose(); e.ch.dispose(); this.entries.delete(id);
  }

  /** Telegraphs and reactions. `localId` is the local player's id (hits on them aren't enemy reactions). */
  onEvent(ev: CombatEvent): void {
    if (ev.t === 'combat_telegraph') {
      const e = this.entries.get(ev.enemyId); if (!e) return;
      if (e.dying || e.view.state === 'dead') return;   // the dead never swing again
      const a = ENEMIES[e.view.archetype].attacks.find((x) => x.id === ev.attackId);
      const clip = a ? enemyAttackClipFor(e.view.archetype, a) : { pose: 'slash' as Pose, sec: ev.windupSec / 0.4 };
      (e.ch as unknown as Partial<Driven>).telegraph?.(ev.attackId, ev.windupSec);
      if (e.lod && !e.animal) e.wind = { total: Math.max(0.2, ev.windupSec), t: 0, seen: false, struck: false, age: 0 };
      e.ch.play(...clipArgs(clip));
    } else if (ev.t === 'combat_hit') this.onHit(ev);
    else if (ev.t === 'combat_enemy_died') { const e = this.entries.get(ev.enemyId); if (e && !e.dying) { e.dying = true; e.ch.play('fall', 1.1, true); } }
  }
  private onHit(h: HitEvent): void {
    if (h.targetKind === 'enemy') {
      const e = this.entries.get(h.targetId); if (!e) return;
      if (isSuccessfulHit(h)) this.hitFeedback(e, h);
      const animal = !!ENEMIES[e.view.archetype].kit.animal;
      const boarding = isBoardingEnemyId(e.id) || PALADIN_ARCHETYPES.has(e.view.archetype) || !animal;   // every Paladin and every humanoid flinches and reels (not only the boarders)
      let r = reactionClip(h, boarding);
      if (boarding && r && !e.dying) {
        // A winding-up or hold-state defender is not interrupted by a scratch (the server keeps the attack going), only by a stagger; the captain only reels from a real stagger.
        const small = r.pose === 'hitReact';
        if (small && (e.boss || e.view.state === 'attack' || e.wind || e.intro)) r = null;
        else if (r.pose === 'reactLarge' && e.intro) r = null;
      }
      if (r && !e.dying) e.ch.play(...clipArgs(r));
      else if (!r && !e.dying && animal && !e.heavy && isSuccessfulHit(h) && e.view.state !== 'attack' && !e.wind && !e.boss) e.ch.play('stagger', 0.45);   // a creature yelps and recoils from a clean hit (heavy ones only rock)
    } else {
      // The enemy's attack was parried: it recoils.
      const e = this.entries.get(h.attackerId); if (e && h.parried) e.ch.play('stagger', 0.8);
    }
  }
  /** A connecting hit: white flash, a splash of blood at chest height spraying away from the attacker, and a short stagger (smaller for heavy creatures). */
  private hitFeedback(e: Entry, h: HitEvent): void {
    e.flash = 0.12;
    const r = e.ch.root, from = this.attackerPos?.(h.attackerId);
    let dx = from ? r.position.x - from.x : -Math.sin(e.heading), dz = from ? r.position.z - from.z : -Math.cos(e.heading);   // unknown attacker: it is in front, so away is behind
    if (Math.hypot(dx, dz) < 1e-3) { dx = -Math.sin(e.heading); dz = -Math.cos(e.heading); }
    const l = Math.hypot(dx, dz); dx /= l; dz /= l;
    const def = ENEMIES[e.view.archetype], kind = bloodKind(e.view.archetype, def.kit.animal as string | undefined);
    const n = dropletCount(kind, this.quality, h.crit);
    this.hits++; this.bloodId = e.id;
    this.bloodFx().splash(r.position.x - e.off.x - dx * 0.1, r.position.y + e.ch.height * e.scale * 0.65, r.position.z - e.off.z - dz * 0.1, dx, dz, kind, n, this.hits * 1.7 + e.id.length);
    // the reel follows the blow: harder for a crit, a staggering hit or a big knockback; the killing blow shoves the body back as it falls
    if (!e.dying || h.killed) e.knock = { age: 0, plan: staggerPlan(e.heavy, staggerForce(h)), dx, dz };
  }
  /** World position (x, z) of an enemy, for float text / health bars. */
  position(id: string): { x: number; y: number; z: number } | null {
    const e = this.entries.get(id); return e ? { x: e.ch.root.position.x, y: e.ch.root.position.y + e.ch.height * e.scale, z: e.ch.root.position.z } : null;
  }
  /** Chest-height world position of an enemy (where a blow lands), or null. */
  chestPos(id: string): { x: number; y: number; z: number } | null {
    const e = this.entries.get(id); return e ? { x: e.ch.root.position.x - e.off.x, y: e.ch.root.position.y + e.ch.height * e.scale * 0.65, z: e.ch.root.position.z - e.off.z } : null;
  }
  /** The one-shot clip currently playing on an enemy (tests / debugging). */
  playingOf(id: string): Pose | null { return this.entries.get(id)?.ch.playing() ?? null; }
  /** The live views. The list is reused between calls (refilled each time): read it right away, do not keep it. */
  /** An enemy's figure (its slash trail follows the figure's own blade), or null. */
  figure(id: string): Character | null { return this.entries.get(id)?.ch ?? null; }
  /** The shared dust / debris kit of the fight (creature-fx.ts: pounce launches and landings, ghost wisps). */
  dustKit(): DustFx { return this.dustFx(); }
  /** Droplets on someone who is not an enemy (the player bitten or clawed): same pool as the enemies' blood. */
  bleed(x: number, y: number, z: number, dx: number, dz: number, kind: 'blood' | 'ecto' | 'sap', count: number): void {
    this.bloodId = ''; this.hits++; this.bloodFx().splash(x, y, z, dx, dz, kind, count, this.hits * 1.7);
  }
  /** Ground height under (x, z) as the fight sees it. */
  groundAt(x: number, z: number): number { return this.gy('', x, z); }
  views(): readonly EnemyView[] { const b = this.viewBuf; b.length = 0; for (const e of this.entries.values()) b.push(e.view); return b; }
  private readonly viewBuf: EnemyView[] = [];

  update(dt: number, t: number): void {
    this.clock += dt;
    const k = 1 - Math.exp(-12 * dt), view = this.viewer?.() ?? null;
    this.frame = (this.frame + 1) | 0;
    for (const e of this.entries.values()) {
      const r = e.ch.root;
      r.position.x -= e.off.x; r.position.z -= e.off.z; e.off.x = 0; e.off.z = 0;   // the visual stagger rides on top of the server position
      const bx = r.position.x, by = r.position.y, bz = r.position.z;
      r.position.lerp(e.target, k);
      let d = e.heading - r.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); r.rotation.y += d * k;
      e.gait.update(dt > 0 ? Math.hypot(r.position.x - bx, r.position.y - by, r.position.z - bz) / dt : 0, dt);
      e.vel = e.gait.speed;
      this.stagger(e, dt);
      if (e.boss) this.bossLook(e);
      this.bodyWeight(e, dt);
      e.flash = Math.max(0, e.flash - dt);
      // Animation level of detail: a far, idle humanoid only needs its pose and clips advanced every 2nd / 3rd frame (the time is banked, so it never plays slow).
      e.acc = Math.min(0.25, e.acc + dt);
      const busy = e.dying || !!e.knock || e.flash > 0 || !!e.wind || !!e.ch.playing() || e.view.state === 'attack' || e.view.state === 'stagger';
      if (e.lod && view && !animDue(this.frame, e.slot, animStride(Math.hypot(r.position.x - view.x, r.position.z - view.z), busy))) continue;
      const adt = e.acc; e.acc = 0;
      if (!e.dying && !e.ch.playing()) e.ch.setPose(poseForState(e.view.state, e.gait.moving, e.gait.fast));
      const own = (e.ch as unknown as { setFlash?(v: number): void }).setFlash;
      if (own) own.call(e.ch, e.flash); else if (e.flash > 0 || e.matFlash?.on) (e.matFlash ??= new MaterialFlash()).set(e.ch.root, e.flash);   // humanoids and animals: tint their own material clones
      const driven = e.ch as unknown as Partial<Driven>;
      driven.drive?.({ state: e.view.state, vel: e.vel, groundY: this.gy(e.id, r.position.x, r.position.z), attackId: e.view.attackId, windup: e.view.windup });
      if (!(e.ch instanceof WraithFigure) && !driven.drive) (e.loco ??= new NpcLoco((x, z) => this.gy(e.id, x, z))).apply(e.ch, r.position.x, r.position.z, r.position.y, r.rotation.y, e.vel, adt, e.scale);
      e.ch.setGroundSpeed?.(e.vel);
      e.ch.update(adt, t);
    }
    this.dust?.update(dt);
    this.blood?.update(dt);
  }
  private frame = 0;
  /** The boss: grows in over the entrance, the ring under him pulses and fades with his death; the entrance ends when the server's hold does. */
  private bossLook(e: Entry): void {
    const age = this.clock - e.seenAt, r = e.ch.root;
    if (e.intro && (age >= CAPTAIN_ENTRANCE_SEC || e.view.state !== 'idle' || e.dying)) { e.intro = false; if (!e.dying && e.ch.playing() === 'axeTaunt') e.ch.stopPlay(); }
    const k = e.intro ? Math.min(1, age / 0.7) : 1, grow = 0.72 + 0.28 * (1 - (1 - k) * (1 - k));
    r.scale.setScalar(e.scale * grow);
    const ring = e.ring; if (ring) {
      (ring.material as THREE.MeshBasicMaterial).opacity = e.dying ? Math.max(0, (ring.material as THREE.MeshBasicMaterial).opacity - 0.02) : 0.3 + 0.12 * Math.sin(this.clock * 3);
      ring.visible = (ring.material as THREE.MeshBasicMaterial).opacity > 0.01;
    }
  }
  /**
   * A humanoid's weight through a blow: it settles back onto the rear foot while it winds up (a hand's breadth of travel and a slight lean), drives forward into the
   * strike and eases back to rest. Visual only, riding on the root like the stagger; wildlife and the big bosses animate their own attacks.
   */
  private bodyWeight(e: Entry, dt: number): void {
    const w = e.wind; if (!w) return;
    if (e.dying || e.view.state === 'stagger' || e.view.state === 'dead') { e.wind = null; return; }
    const r = e.ch.root, left = e.view.state === 'attack' ? e.view.windup ?? 0 : 0;
    let amt: number;
    if (!w.struck) {
      w.t += dt; if (left > 0) w.seen = true;
      if ((w.seen && left <= 0) || w.t > w.total + 0.4) { w.struck = true; w.age = 0; amt = followThrough(0); }
      else amt = anticipation(left > 0 ? 1 - left / w.total : Math.min(1, w.t / w.total));
    } else { w.age += dt; if (w.age > 0.8) { e.wind = null; return; } amt = followThrough(w.age); }
    const m = -amt * 0.16 * e.scale * (e.heavy ? 0.4 : 1), fx = Math.sin(r.rotation.y), fz = Math.cos(r.rotation.y);
    e.off.x += fx * m; e.off.z += fz * m; r.position.x += fx * m; r.position.z += fz * m;
    r.rotation.x += -0.07 * amt;
  }
  /** Rocks the figure back along the blow for a moment: a small eased step away and a lean (root offset only, never the server position). */
  private stagger(e: Entry, dt: number): void {
    const r = e.ch.root, kn = e.knock;
    if (!kn || e.dying) { e.knock = null; r.rotation.x = 0; return; }
    kn.age += dt;
    if (kn.age >= kn.plan.dur) { e.knock = null; r.rotation.x = 0; return; }
    const c = staggerCurve(kn.age, kn.plan.dur);
    e.off.x = kn.dx * kn.plan.step * c; e.off.z = kn.dz * kn.plan.step * c;
    r.position.x += e.off.x; r.position.z += e.off.z;
    r.rotation.x = -kn.plan.lean * staggerLean(kn.age, kn.plan.dur);
  }
  /** 0..1 white-flash amount for a hit enemy (the host material can use it). */
  flash(id: string): number { return this.entries.get(id)?.flash ?? 0; }
  dispose(): void { for (const [id, e] of [...this.entries]) this.remove(id, e); this.dust?.dispose(); this.dust = null; this.blood?.dispose(); this.blood = null; }
}
/** A small stable integer from an id: which frame slot a far figure updates in, so they do not all update on the same frame. */
function slotOf(id: string): number { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return Math.abs(h) % 6; }
const clipArgs = (c: { pose: Pose; sec: number; hold?: boolean }): [Pose, number, boolean] => [c.pose, c.sec, !!c.hold];
