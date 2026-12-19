// Pure mapping from combat data/events to animation, look and feedback. No THREE, no DOM: unit-testable.
import { impactFeel, impactKind, HITSTOP_CAP } from './impact-plan';
import { slowMoScale } from './combat-feel';
import { APPEARANCE_OPTIONS, IMPACT_U, enemyTiming, weaponTiming, BEARD_STYLES, COAT_STYLES, HAT_STYLES, encodeAppearance, hashSeed, type EnemyAttack, type EnemyDef, type EnemyView, type HitEvent, type WeaponDef } from '@ahoy/shared';
import type { CombatProp, Pose } from './characters';
import { clipImpactU } from './characters/poses';

export interface Clip { pose: Pose; sec: number; hold?: boolean; }

/** Hand prop for a weapon family. */
/** The Old Rusty Sword has its own hand prop; it still uses the cutlass slash clips. */
export const propFor = (w: Pick<WeaponDef, 'family'>): CombatProp => (w.family === 'dagger' ? 'dagger' : w.family === 'sword' ? 'rustySword' : 'cutlass');

/** Prop carried for a weapon, or null for bare fists (nothing to carry or sheathe). */
export const propOf = (w: Pick<WeaponDef, 'family'>): CombatProp | null => (w.family === 'fists' ? null : propFor(w));

/** Clip for a swing; timing comes from shared/combat/timing.ts so the visible cut matches the server's strike. */
export function attackClip(w: WeaponDef, comboIndex: number): Clip {
  const t = weaponTiming(w, comboIndex);
  return { pose: t.pose, sec: t.clipSec };
}
/** Held pose while guard/aim is up (loops). */
export const stancePose = (w: WeaponDef, guarding: boolean): 'guard' | null => (guarding && w.blockStaminaCost > 0 ? 'guard' : null);

/** Enemy telegraph clip: stretched so the cut lands exactly when the server strikes (end of the wind-up). */
export function enemyAttackClip(a: Pick<EnemyAttack, 'kind' | 'windupSec' | 'activeSec' | 'recoverSec' | 'damage'>): Clip {
  const t = enemyTiming(a);
  return { pose: t.pose, sec: t.clipSec };
}

/** Enemy archetypes of the ship-to-ship boarding fight (the defenders and their captain; their ids start with `bf:`). */
export const BOARDING_ARCHETYPES: ReadonlySet<string> = new Set(['boarder', 'boarder_stabber', 'boarder_brute', 'ship_captain']);
/** The human enemies of the islands (scavengers, raiders, stalkers, brutes, sentinels, champions): drawn as the Paladin, like the enemy crews of ships. */
export const ISLAND_HUMAN_ARCHETYPES: ReadonlySet<string> = new Set(['scavenger', 'raider', 'stalker', 'brute', 'sentinel', 'elite']);
/** Every enemy archetype drawn as the Paladin, with his motion-captured fight clips. */
export const PALADIN_ARCHETYPES: ReadonlySet<string> = new Set([...BOARDING_ARCHETYPES, ...ISLAND_HUMAN_ARCHETYPES]);
export const isBoardingEnemyId = (id: string): boolean => id.startsWith('bf:');
/** Boarding-fight attack -> the motion-captured clip it plays (by archetype, then attack id). Anything missing falls back to enemyTiming's pose. */
const BOARDING_CLIPS: Readonly<Record<string, Readonly<Record<string, Pose>>>> = {
  boarder: { slash: 'slash', lunge: 'stab' },
  boarder_stabber: { stab: 'bayonetStab', stab_double: 'daggerStab' },
  boarder_brute: { overhead: 'axeDown', sweep: 'axeBackhand' },
  scavenger: { jab: 'bayonetStab' },
  raider: { slash: 'slash', lunge: 'stab' },
  stalker: { ambush_stab: 'daggerStab' },
  brute: { overhead: 'axeDown', sweep: 'axeBackhand' },
  sentinel: { shield_bash: 'axeKick' },
  elite: { combo_a: 'axeCombo', rend: 'axeDown' },
  ship_captain: { cleave: 'axeDown', combo: 'axeCombo', backhand: 'axeBackhand', spin: 'axeSpin', kick: 'axeKick', leap: 'axeLeap' },
};
/** Pose impact fractions the telegraph is stretched by: a captured clip lands its blow at its own impact fraction, the three generic poses at IMPACT_U. */
const impactOf = (pose: Pose): number => (pose === 'slash' || pose === 'stab' || pose === 'lunge' ? IMPACT_U[pose] : clipImpactU(pose));
/**
 * The telegraph clip of an enemy attack. For the boarding-fight archetypes each attack has its own captured clip; every other enemy (and a boarding attack
 * we have no clip for) is exactly enemyAttackClip. Either way the clip is stretched so its blow lands when the wind-up ends, which is when the server resolves it.
 */
export function enemyAttackClipFor(archetype: string, a: Pick<EnemyAttack, 'id' | 'kind' | 'windupSec' | 'activeSec' | 'recoverSec' | 'damage'>): Clip {
  const pose = BOARDING_CLIPS[archetype]?.[a.id];
  if (!pose) return enemyAttackClip(a);
  return { pose, sec: Math.max(0.2, a.windupSec) / impactOf(pose) };
}

/**
 * What a hit does to the *target's* animation. Parry beats stagger beats nothing. `boarding`: a defender of a boarded ship also flinches (a small reaction, `hitReact`,
 * for any damage) and reels (`reactLarge`) when staggered or guard-broken; island enemies pass nothing and behave as before.
 */
export function reactionClip(e: Pick<HitEvent, 'parried' | 'blocked' | 'staggered' | 'guardBroken' | 'killed'> & Partial<Pick<HitEvent, 'damage'>>, boarding = false): Clip | null {
  if (e.killed) return { pose: 'fall', sec: 1.1, hold: true };
  if (e.parried) return { pose: 'parry', sec: 0.7 };
  if (e.guardBroken || e.staggered) return boarding ? { pose: 'reactLarge', sec: 1.1 } : { pose: 'stagger', sec: 0.6 };
  if (e.blocked) return { pose: 'parry', sec: 0.7 };
  if (boarding && (e.damage ?? 0) > 0) return { pose: 'hitReact', sec: 0.6 };
  return null;
}

// ───────── look kits ─────────
const idx = (list: readonly string[], v: string, fallback: string) => Math.max(0, list.indexOf(list.includes(v) ? v : fallback));
const HAT_ALIAS: Record<string, string> = { hood: 'bandana', helm: 'cap' };
const COAT_ALIAS: Record<string, string> = { patched: 'shirt', light: 'vest', armor: 'longcoat', hide: 'shirt' };
/** Deterministic packed Appearance for an enemy id + archetype kit (outside Appearance's own persisted fields). */
export function enemyLook(id: string, kit: EnemyDef['kit'], accent?: number): number {
  const h = hashSeed(id);
  return encodeAppearance({
    skin: h % APPEARANCE_OPTIONS.skin, hair: (h >>> 3) % APPEARANCE_OPTIONS.hair,
    hat: idx(HAT_STYLES, HAT_ALIAS[kit.hat] ?? kit.hat, 'none'), beard: (h >>> 7) % BEARD_STYLES.length,
    coat: idx(COAT_STYLES, COAT_ALIAS[kit.coat] ?? kit.coat, 'shirt'), accent: accent !== undefined ? Math.max(0, Math.min(APPEARANCE_OPTIONS.accent - 1, accent)) : (h >>> 11) % APPEARANCE_OPTIONS.accent,
    eyepatch: kit.mask ? 1 : 0, build: kit.build,
  });
}
/** The enemy pirate crew's colour: every defender wears the crimson accent (ACCENT_COLORS[1]); their captain the gold one (index 0). */
export const CREW_ACCENT = 1, CAPTAIN_ACCENT = 0;
export const kitProp = (kit: EnemyDef['kit']): CombatProp => (kit.prop === 'dagger' ? 'dagger' : kit.prop === 'spear' ? 'harpoon' : 'cutlass');

// ───────── hit feedback ─────────
export interface FloatText { id: number; x: number; z: number; text: string; kind: 'dmg' | 'crit' | 'block' | 'parry' | 'hurt'; age: number; ttl: number }
export interface FxState {
  texts: FloatText[]; shake: number; hitStop: number; flash: Map<string, number>;
  /** Shake pattern frequency of the latest jolt (combat-feel.ts SHAKE_FREQ). */
  shakeFreq: number;
  /** Brief slow motion (perfect parry, guard break, a boss's last blow): seconds left of `slowTotal`. */
  slowMo: number; slowTotal: number;
}
export const newFx = (): FxState => ({ texts: [], shake: 0, hitStop: 0, flash: new Map(), shakeFreq: 1, slowMo: 0, slowTotal: 0 });
/** Start (or extend) a slow motion of `sec` seconds. */
export function slowMotion(fx: FxState, sec: number): void { if (sec > fx.slowMo) { fx.slowMo = sec; fx.slowTotal = sec; } }
let nextText = 1;
/** Registers feedback for one hit. `pos` is the victim's world position; `mine` = the local player is involved. */
export function addHitFeedback(fx: FxState, e: HitEvent, pos: { x: number; z: number }, mineHit: boolean, mineVictim: boolean, tier = 1, heavy = false): void {
  const push = (text: string, kind: FloatText['kind'], ttl = 0.9) => fx.texts.push({ id: nextText++, x: pos.x, z: pos.z, text, kind, age: 0, ttl });
  const feel = impactFeel(impactKind(e), tier, heavy), jolt = (shake: number, stop: number): void => { fx.shake = Math.max(fx.shake, shake); fx.hitStop = Math.max(fx.hitStop, Math.min(HITSTOP_CAP, stop)); };
  if (e.parried) { push('PARRY', 'parry'); jolt(feel.shake, feel.hitStop); }
  else if (e.blocked) { push(e.guardBroken ? 'GUARD BREAK' : 'BLOCK', 'block'); if (e.guardBroken) jolt(feel.shake, mineHit ? feel.hitStop : 0); else fx.shake = Math.max(fx.shake, mineHit ? feel.shake : 0.1); }
  else if (e.damage > 0) {
    push(String(Math.round(e.damage)), mineVictim ? 'hurt' : e.crit ? 'crit' : 'dmg');
    fx.flash.set(e.targetId, 0.12);
    if (mineVictim) fx.shake = Math.max(fx.shake, Math.min(0.6, 0.15 + e.damage / 30));
    // Every blow that lands jolts the camera (more for a heavy hit, a crit or the kill, a higher weapon tier or a big target) so a combo reads as a string of impacts.
    else if (mineHit) jolt(e.killed || e.crit ? feel.shake : feel.shake + Math.min(0.1, e.damage / 150), feel.hitStop);
  }
  if (fx.texts.length > 24) fx.texts.splice(0, fx.texts.length - 24);
}
export function stepFx(fx: FxState, dt: number): void {
  for (const t of fx.texts) t.age += dt;
  fx.texts = fx.texts.filter((t) => t.age < t.ttl);
  fx.shake = Math.max(0, fx.shake - dt * 2.5); fx.hitStop = Math.max(0, fx.hitStop - dt); fx.slowMo = Math.max(0, fx.slowMo - dt);
  for (const [k, v] of fx.flash) { if (v - dt <= 0) fx.flash.delete(k); else fx.flash.set(k, v - dt); }
}
/** Time scale to apply to animation during hit-stop (brief freeze that sells impact). */
export const timeScale = (fx: FxState): number => (fx.hitStop > 0 ? 0.08 : slowMoScale(fx.slowMo, fx.slowTotal));

/** Health bar visibility: only damaged or alerted enemies, never corpses. */
export const showHealthBar = (v: EnemyView): boolean => v.state !== 'dead' && v.state !== 'idle' ? true : v.state === 'idle' && v.hp < v.maxHp;
