// Pure mapping from combat data/events to animation, look and feedback. No THREE, no DOM: unit-testable.
import { impactFeel, impactKind, HITSTOP_CAP } from './impact-plan';
import { APPEARANCE_OPTIONS, enemyTiming, weaponTiming, BEARD_STYLES, COAT_STYLES, HAT_STYLES, encodeAppearance, hashSeed, type EnemyAttack, type EnemyDef, type EnemyView, type HitEvent, type WeaponDef } from '@ahoy/shared';
import type { CombatProp, Pose } from './characters';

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

/** What a hit does to the *target's* animation. Parry beats stagger beats nothing. */
export function reactionClip(e: Pick<HitEvent, 'parried' | 'blocked' | 'staggered' | 'guardBroken' | 'killed'>): Clip | null {
  if (e.killed) return { pose: 'fall', sec: 1.1, hold: true };
  if (e.parried) return { pose: 'parry', sec: 0.7 };
  if (e.guardBroken || e.staggered) return { pose: 'stagger', sec: 0.6 };
  if (e.blocked) return { pose: 'parry', sec: 0.7 };
  return null;
}

// ───────── look kits ─────────
const idx = (list: readonly string[], v: string, fallback: string) => Math.max(0, list.indexOf(list.includes(v) ? v : fallback));
const HAT_ALIAS: Record<string, string> = { hood: 'bandana', helm: 'cap' };
const COAT_ALIAS: Record<string, string> = { patched: 'shirt', light: 'vest', armor: 'longcoat', hide: 'shirt' };
/** Deterministic packed Appearance for an enemy id + archetype kit (outside Appearance's own persisted fields). */
export function enemyLook(id: string, kit: EnemyDef['kit']): number {
  const h = hashSeed(id);
  return encodeAppearance({
    skin: h % APPEARANCE_OPTIONS.skin, hair: (h >>> 3) % APPEARANCE_OPTIONS.hair,
    hat: idx(HAT_STYLES, HAT_ALIAS[kit.hat] ?? kit.hat, 'none'), beard: (h >>> 7) % BEARD_STYLES.length,
    coat: idx(COAT_STYLES, COAT_ALIAS[kit.coat] ?? kit.coat, 'shirt'), accent: (h >>> 11) % APPEARANCE_OPTIONS.accent,
    eyepatch: kit.mask ? 1 : 0, build: kit.build,
  });
}
export const kitProp = (kit: EnemyDef['kit']): CombatProp => (kit.prop === 'dagger' ? 'dagger' : kit.prop === 'spear' ? 'harpoon' : 'cutlass');

// ───────── hit feedback ─────────
export interface FloatText { id: number; x: number; z: number; text: string; kind: 'dmg' | 'crit' | 'block' | 'parry' | 'hurt'; age: number; ttl: number }
export interface FxState { texts: FloatText[]; shake: number; hitStop: number; flash: Map<string, number> }
export const newFx = (): FxState => ({ texts: [], shake: 0, hitStop: 0, flash: new Map() });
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
  fx.shake = Math.max(0, fx.shake - dt * 2.5); fx.hitStop = Math.max(0, fx.hitStop - dt);
  for (const [k, v] of fx.flash) { if (v - dt <= 0) fx.flash.delete(k); else fx.flash.set(k, v - dt); }
}
/** Time scale to apply to animation during hit-stop (brief freeze that sells impact). */
export const timeScale = (fx: FxState): number => (fx.hitStop > 0 ? 0.08 : 1);

/** Health bar visibility: only damaged or alerted enemies, never corpses. */
export const showHealthBar = (v: EnemyView): boolean => v.state !== 'dead' && v.state !== 'idle' ? true : v.state === 'idle' && v.hp < v.maxHp;
