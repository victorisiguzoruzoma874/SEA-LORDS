// What the Paladin (world/model-library.ts `paladin`, tools/models/build-paladin.mjs) plays for each of the game's poses. Pure and unit tested (paladin-motion.test.ts).
//
// The model carries 26 clips cut from the Mixamo FBX set (the file's own names; `extras` give each one's length, loop flag, ground speed and blow time):
//   loops      Idle (the boxer's guard), Walk, Run, LookAround (searching: stands, crouches, rummages, stands), Squat (the low part of it)
//   cuts       slash, slash2, slashJump (Sword And Shield Slash: two cuts and a leaping one), axeCombo, axeCombo1b, axeCombo2a/b/c, axeCombo3a/b (the three combos, cut apart),
//              axeDown, axeBackhand, axeSpin (360° low), axeKick, axeLeap, axeLeap2 (run-jump), heavySlash (an Unreal mannequin's, retargeted)
//   thrusts    bayonetStab, daggerStab
//   reactions  hitReact (a flinch), reactLarge (reeling back from the right)
// A pose is either a STATE (loop: idle, walk, run, the chores; an attack pose set with setPose chains cuts one after another) or a SHOT (Character.play: played once,
// stretched so its blow lands when the game says: the server's strike for an enemy, the weapon's impact for a swing).
import { IMPACT_U } from '@ahoy/shared';
import type { ClipInfo } from '../model-library';
import type { Pose } from './index';
import { clipImpactU } from './poses';

/** The models that play by clip name instead of through the five base acts. */
export const RICH_MODELS: ReadonlySet<string> = new Set(['paladin', 'voidpirate']);   // the Void Pirate carries the same clip set (tools/models/build-voidpirate.mjs)
export const isRichModel = (id: string): boolean => RICH_MODELS.has(id);

/** Cuts that stand for a generic swing (the sword-and-shield cuts and the combos' single blows), lightest first. */
export const SLASH_CUTS = ['slash', 'slash2', 'axeCombo2a', 'axeCombo3a', 'axeCombo2b', 'axeCombo3b', 'axeCombo1b', 'axeCombo2c'] as const;

/** The cuts each attack pose can play; a fighter walks through them in turn (`pick`), so two swings in a row differ. The first is the pose's own. */
const SHOTS: Readonly<Partial<Record<Pose, readonly string[]>>> = {
  attack: SLASH_CUTS, slash: SLASH_CUTS,
  stab: ['bayonetStab', 'daggerStab'],
  lunge: ['slashJump', 'axeLeap2'],
  bayonetStab: ['bayonetStab'], daggerStab: ['daggerStab'],
  axeDown: ['axeDown', 'heavySlash'], axeBackhand: ['axeBackhand'], axeSpin: ['axeSpin'], axeKick: ['axeKick'],
  axeLeap: ['axeLeap', 'axeLeap2'], axeCombo: ['axeCombo', 'axeCombo2a', 'axeCombo3a'],
  hitReact: ['hitReact'], reactLarge: ['reactLarge'], stagger: ['reactLarge'], hurt: ['hitReact'], parry: ['hitReact'],
  fall: ['reactLarge'],
};

/** Poses that swing a weapon: the clip's blow is stretched to land when the caller says. */
export const ATTACK_POSES: ReadonlySet<Pose> = new Set<Pose>(['attack', 'slash', 'stab', 'lunge', 'bayonetStab', 'daggerStab', 'axeDown', 'axeBackhand', 'axeSpin', 'axeKick', 'axeLeap', 'axeCombo']);
export const isAttackPose = (p: Pose): boolean => ATTACK_POSES.has(p);

/** The loop a standing / moving pose plays. */
export function loopClip(pose: Pose): 'Idle' | 'Walk' | 'Run' | 'Squat' | 'LookAround' {
  switch (pose) {
    case 'walk': case 'board': case 'climb': case 'swim': return 'Walk';
    case 'run': case 'swimFast': return 'Run';
    case 'repair': case 'work': return 'Squat';
    case 'bail': case 'haul': case 'fishing': return 'LookAround';
    default: return 'Idle';   // idle, helm, cannons, guard, trade, cheer, wave, taunt, water poses, and an attack pose between its cuts
  }
}

/** True if a pose is only ever a shot (never held as a state). */
export const isShotPose = (p: Pose): boolean => !!SHOTS[p];

/** The clip for the `n`th play of a pose (stable and varied); null when the pose is a loop. */
export function pickShot(pose: Pose, n: number): string | null {
  const list = SHOTS[pose]; if (!list) return null;
  return list[((n % list.length) + list.length) % list.length];
}
export const shotCount = (pose: Pose): number => SHOTS[pose]?.length ?? 0;

/** Where in the shot (0..1) the CALLER believes the blow lands: the baked fraction for a captured pose, the generic one for slash / stab / lunge. */
export function assumedImpactU(pose: Pose): number {
  return pose === 'slash' || pose === 'attack' ? IMPACT_U.slash : pose === 'stab' ? IMPACT_U.stab : pose === 'lunge' ? IMPACT_U.lunge : clipImpactU(pose);
}

export interface ShotPlan { clip: string; speed: number; freezeAt?: number }
const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);

/**
 * How to play `clip` for a shot of `durationSec`. A swing is timed by its blow: the clip runs at the speed that puts its own impact at the moment the caller expects
 * it (`durationSec` × the caller's impact fraction), so the sword lands with the server's strike whatever cut was picked. Anything else (a flinch, a reel) is fitted to
 * the whole duration. A held shot (a fall) plays the reel and stops it at the turn, while the body topples.
 */
export function planShot(pose: Pose, clip: string, durationSec: number, info: Pick<ClipInfo, 'duration' | 'impact'> | null, hold = false): ShotPlan {
  const dur = Math.max(0.05, durationSec);
  if (!info) return { clip, speed: 1 };
  if (hold) { const speed = clamp(info.duration / Math.max(0.5, dur) * 1.1, 1, 2.2); return { clip, speed, freezeAt: Math.min(info.duration * 0.6, info.duration - 0.05) }; }
  if (isAttackPose(pose) && info.impact !== undefined && info.impact > 0) {
    const want = dur * assumedImpactU(pose);
    return { clip, speed: clamp(info.impact / Math.max(0.05, want), 0.45, 3) };
  }
  return { clip, speed: clamp(info.duration / dur, 0.6, 2.6) };
}

/** Playback speed of a walk or run loop so the feet keep pace with a ground speed (m/s): `natural` is the clip's own, 0 when unknown. Standing still → 1. */
export function locomotionSpeed(groundSpeed: number, natural: number): number {
  if (!(natural > 0.1) || !(groundSpeed > 0.05)) return 1;
  return clamp(groundSpeed / natural, 0.55, 1.7);
}
