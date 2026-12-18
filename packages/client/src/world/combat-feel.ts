// Pure planning (no THREE, no DOM) of how a combat moment FEELS to the local player: the camera shake (strength and its pattern), the FOV
// punch-in / recoil, the red hurt flash, the haptic pulse, a brief slow motion for the moments that earn it, the on-screen direction a blow
// came from and the low-health warning. Every number lives here so the feel of the whole fight is tuned in one place; combat-install.ts
// turns them into camera, overlay, haptics and audio calls when the server's events arrive (the server stays authoritative for damage).

/** Shake patterns: how fast the camera trembles. A light hit is a quick buzz, an axe or a landing a slower jolt, a boss a deep rumble. */
export type ShakePattern = 'light' | 'heavy' | 'boss' | 'blast' | 'hurt';
/** Frequency multiplier of each pattern for camerafx.ts (1 = the cannon jolt it was tuned on). */
export const SHAKE_FREQ: Readonly<Record<ShakePattern, number>> = { light: 1.35, heavy: 0.8, boss: 0.5, blast: 1.0, hurt: 1.15 };

/** Haptic pulses, light to heavy. */
export type HapticKind = 'light' | 'heavy' | 'block' | 'crit' | 'hurt' | 'boss' | 'grab';
/** [duration ms, strong motor 0..1, weak motor 0..1] for a gamepad rumble; the phone gets the same duration (it has one motor). */
export const HAPTIC: Readonly<Record<HapticKind, readonly [number, number, number]>> = {
  light: [45, 0.15, 0.45], heavy: [110, 0.6, 0.5], block: [60, 0.3, 0.8], crit: [140, 0.75, 0.6], hurt: [120, 0.55, 0.35], boss: [260, 1, 0.5], grab: [380, 0.7, 0.25],
};

/** What dealt a blow to the player: a fighter's weapon, an animal's teeth or claws, a grab, a ghost, a boss's body or its magic. */
export type HurtSource = 'blade' | 'blunt' | 'bite' | 'claw' | 'grab' | 'ghost' | 'boss' | 'magic';

export interface HurtFeel { flash: number; shake: number; pattern: ShakePattern; /** FOV degrees: + = the view is knocked back (recoil) */ recoil: number; haptic: HapticKind; vignetteHue: 'red' | 'ghost' | 'magic' }
/**
 * The local player was hit for `damage` out of `maxHp`. A scratch is a short red edge pulse; a big bite, a boss blow or a grab knocks the view back,
 * rumbles harder and shakes in its own pattern. A blocked blow (`blocked`) only jars the arms: no red, a small buzz.
 */
export function hurtFeel(damage: number, maxHp: number, source: HurtSource, blocked = false): HurtFeel {
  const frac = Math.max(0, Math.min(1, damage / Math.max(1, maxHp)));
  if (blocked) return { flash: 0, shake: source === 'boss' ? 0.34 : 0.16, pattern: source === 'boss' ? 'boss' : 'light', recoil: source === 'boss' ? 0.6 : 0.2, haptic: 'block', vignetteHue: 'red' };
  const big = source === 'boss' || source === 'grab' || source === 'magic';
  const shake = Math.min(0.75, 0.2 + frac * 1.6 + (big ? 0.15 : 0));
  return {
    flash: Math.min(0.85, 0.28 + frac * 2.2),
    shake,
    pattern: source === 'boss' ? 'boss' : source === 'magic' ? 'blast' : 'hurt',
    recoil: Math.min(2.2, 0.5 + frac * 6 + (big ? 0.5 : 0)),
    haptic: source === 'boss' ? 'boss' : source === 'grab' ? 'grab' : frac > 0.12 ? 'heavy' : 'hurt',
    vignetteHue: source === 'ghost' ? 'ghost' : source === 'magic' ? 'magic' : 'red',
  };
}

/** How the visual weapon swings: the Sea Lord's battle axe, a sword (the Paladins and the pirate crew) or a small blade. */
export type WeaponLook = 'axe' | 'sword' | 'dagger';

export interface StrikeFeel { punch: number; pattern: ShakePattern; shakeMul: number; slowMo: number; haptic: HapticKind | null }
/**
 * A blow the local player landed. An axe hits heavier than a sword (more shake, the slower jolt pattern, a stronger pulse); a crit, a kill and a
 * parry punch the view in; a kill of a boss, a parry and a guard break slow time for an instant. `kind` is impact-plan.ts's ImpactKind.
 */
export function strikeFeel(kind: 'hit' | 'crit' | 'kill' | 'parry' | 'block' | 'break', look: WeaponLook, bossTarget: boolean, leap = false): StrikeFeel {
  const axe = look === 'axe';
  const shakeMul = (axe ? 1.3 : look === 'dagger' ? 0.8 : 1) * (leap ? 1.35 : 1) * (bossTarget ? 1.15 : 1);
  const pattern: ShakePattern = axe || leap ? 'heavy' : 'light';
  switch (kind) {
    case 'kill': return { punch: bossTarget ? -2.4 : -1.1, pattern, shakeMul, slowMo: bossTarget ? 0.9 : 0, haptic: 'crit' };
    case 'crit': return { punch: -0.9, pattern, shakeMul, slowMo: 0, haptic: 'crit' };
    case 'parry': return { punch: -1.2, pattern: 'light', shakeMul: 1, slowMo: 0.35, haptic: 'block' };
    case 'break': return { punch: -1.0, pattern: 'heavy', shakeMul: 1.1, slowMo: 0.25, haptic: 'heavy' };
    case 'block': return { punch: 0, pattern: 'light', shakeMul: 0.8, slowMo: 0, haptic: 'block' };
    default: return { punch: axe || leap ? -0.35 : 0, pattern, shakeMul, slowMo: 0, haptic: axe || leap ? 'heavy' : 'light' };
  }
}

/** Animation time scale during a slow motion that has `left` of `total` seconds to run: drops to 0.3 at once, then eases back to 1. */
export function slowMoScale(left: number, total: number): number {
  if (left <= 0 || total <= 0) return 1;
  const u = 1 - left / total;   // 0 at the start
  return u < 0.35 ? 0.3 : 0.3 + 0.7 * ((u - 0.35) / 0.65) ** 2;
}

/**
 * Where on screen a blow came from, as an angle around the screen centre (0 = straight up = in front of you, + = clockwise = to the right).
 * `camYaw` is the camera's heading in the game's convention (0 = looking along +Z, + toward +X).
 */
export function damageAngle(from: { x: number; z: number }, me: { x: number; z: number }, camYaw: number): number {
  const a = Math.atan2(from.x - me.x, from.z - me.z) - camYaw;
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** The screen-edge hurt effects (flash, damage arcs, vignette) only show at or below this share of health. */
export const HURT_EDGE_AT = 0.5;
/** Low-health warning 0..1: nothing above half health, a faint edge at half, full at 10 % or less. */
export function lowHealth(hp: number, maxHp: number): number {
  if (maxHp <= 0 || hp <= 0) return 0;
  const f = hp / maxHp;
  return f > HURT_EDGE_AT ? 0 : Math.min(1, 0.15 + (HURT_EDGE_AT - f) / 0.4);
}
/** Seconds between heartbeats at warning level `k` (0..1): 1.0 s slow thump to 0.55 s racing. */
export const heartbeatGap = (k: number): number => 1.0 - 0.45 * Math.max(0, Math.min(1, k));
