// Pure planning (no THREE, no DOM) for Captain Harrow Gale's view (captain-view.ts): which Axe Captain clip each of his attacks plays and when its blow lands
// in that clip, how he rises out of the deck on his entrance, and how the telegraph zones fill. The server owns every number about danger (boss.ts).
import type { AxeClipId } from './characters/axe-captain-data';

/** One swing cut out of a clip: wind-up from `t0`, the blow at `hit`, the follow-through to `t1` (s in the source clip). */
export interface CaptainCut { clip: AxeClipId; t0: number; hit: number; t1: number }
export const CAPTAIN_CUTS: Readonly<Record<string, CaptainCut>> = {
  cleave: { clip: 'spin', t0: 0.3, hit: 1.0, t1: 1.8 },          // the low 360 sweep
  slam: { clip: 'downward', t0: 0.1, hit: 0.85, t1: 1.4 },       // the anchor chopped down
  tide_surge: { clip: 'taunt', t0: 0.0, hit: 1.1, t1: 2.0 },     // arms thrown wide, the hold floods
  ghost_broadside: { clip: 'backhand', t0: 0.3, hit: 1.1, t1: 1.9 },   // a wave of the hand: the drowned guns answer
  intro: { clip: 'taunt', t0: 0.0, hit: 1.2, t1: 2.0 },
  phase: { clip: 'taunt', t0: 0.0, hit: 1.0, t1: 2.0 },
};
export const cutFor = (attack: string): CaptainCut => CAPTAIN_CUTS[attack] ?? CAPTAIN_CUTS.cleave;

/** Clip time and playback weight at `t` seconds into a telegraph of `seconds`: the wind-up is stretched so the blow lands exactly at the strike. */
export function cutTime(cut: CaptainCut, t: number, seconds: number): { time: number; weight: number; struck: boolean } {
  const s = Math.max(0.2, seconds);
  if (t < s) { const u = Math.max(0, t) / s; return { time: cut.t0 + (cut.hit - cut.t0) * u, weight: Math.min(1, t / 0.18 + 0.001), struck: false }; }
  const after = t - s, len = cut.t1 - cut.hit;
  return { time: Math.min(cut.t1, cut.hit + after), weight: Math.max(0, Math.min(1, (len - after) / 0.3)), struck: true };
}

export const ENTRANCE_SEC = 2;
const ease = (x: number): number => { const t = x < 0 ? 0 : x > 1 ? 1 : x; return t * t * (3 - 2 * t); };
/** The entrance at `t` s: he climbs out of the deck (lift 0 = buried, 1 = standing), the mist and swirl build (gather 0..1) and he roars at the end (roar 0..1 peaks at ROAR_AT). */
export const ROAR_AT = 1.45;
export function entranceAt(t: number): { lift: number; gather: number; roar: number; done: boolean } {
  return {
    lift: ease((t - 0.1) / 1.3), gather: ease(t / 1.35) * (1 - ease((t - 1.45) / 0.35)),
    roar: t < ROAR_AT ? 0 : Math.exp(-(t - ROAR_AT) * 5) * ease((t - ROAR_AT) / 0.06), done: t >= ENTRANCE_SEC,
  };
}
/** The sinking of a defeated captain: 0 = standing .. 1 = gone, over `sec` seconds. */
export const sinkAt = (t: number, sec = 3.2): number => ease(t / sec);

/** Fill of a telegraph zone (0..1): swells with an accelerating curve so the last beat before the strike is the brightest. */
export const zoneFill = (t: number, seconds: number): number => { const u = Math.max(0, Math.min(1, t / Math.max(0.2, seconds))); return u * u * (1.6 - 0.6 * u); };
/** Where each ghost cannonball comes from: out over the water beyond the mark, high up (`d` m outward from the centre along the mark's bearing). */
export function broadsideOrigin(centre: { x: number; z: number }, mark: { x: number; z: number }, out = 14, height = 12): [number, number, number] {
  const dx = mark.x - centre.x, dz = mark.z - centre.z, d = Math.hypot(dx, dz) || 1;
  return [mark.x + (dx / d) * out, height, mark.z + (dz / d) * out];
}
