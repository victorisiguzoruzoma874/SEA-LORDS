// Pure planning (no THREE, no DOM) for the player's melee IMPACT feedback: what kind of blow a HitEvent is, how it looks (colours, spark fan, ring, glint)
// and how hard it jolts the camera / freezes the frame. impact-fx.ts draws it. Client-only visuals: the server stays authoritative for damage.
import type { Quality } from '../state/store';
import { hash01 } from './boss-fx-plan';

export type ImpactKind = 'hit' | 'crit' | 'kill' | 'parry' | 'block' | 'break';
export interface ImpactEventLike { parried?: boolean; blocked?: boolean; guardBroken?: boolean; crit?: boolean; killed?: boolean }

export function impactKind(e: ImpactEventLike): ImpactKind {
  if (e.parried) return 'parry';
  if (e.guardBroken) return 'break';
  if (e.blocked) return 'block';
  if (e.killed) return 'kill';
  return e.crit ? 'crit' : 'hit';
}

export interface ImpactStyle {
  kind: ImpactKind;
  /** Hot centre (gold-white) and the cooler edge of the spark / ring. 0xRRGGBB. */
  core: number; edge: number;
  sparks: number; /** half-angle (rad) of the spark fan about the swing direction */ spread: number; speed: number;
  ring: boolean; ringR: number; glint: boolean; /** size (m) of the hit flash */ flash: number;
}
const BASE: Record<ImpactKind, { core: number; edge: number; sparks: number; spread: number; speed: number; ring: boolean; ringR: number; glint: boolean; flash: number }> = {
  hit: { core: 0xfff1c4, edge: 0xffa830, sparks: 8, spread: 0.7, speed: 4.2, ring: false, ringR: 1.2, glint: true, flash: 0.9 },
  crit: { core: 0xfff7dc, edge: 0xff7a1c, sparks: 14, spread: 0.9, speed: 5.4, ring: true, ringR: 1.7, glint: true, flash: 1.5 },
  kill: { core: 0xfff7dc, edge: 0xff5a14, sparks: 18, spread: 1.1, speed: 6.0, ring: true, ringR: 2.1, glint: true, flash: 1.9 },
  parry: { core: 0xffffff, edge: 0xffd35a, sparks: 16, spread: 1.5, speed: 6.2, ring: true, ringR: 2.0, glint: true, flash: 1.7 },
  block: { core: 0xd8dde6, edge: 0x7f8896, sparks: 6, spread: 0.9, speed: 3.0, ring: false, ringR: 1.0, glint: false, flash: 0.6 },
  break: { core: 0xffffff, edge: 0xff4020, sparks: 20, spread: 1.7, speed: 6.8, ring: true, ringR: 2.5, glint: true, flash: 2.1 },
};
/** What the blow struck (combat-audio.ts Surface): armour throws bright steel sparks, flesh a duller red-hot flash (the blood is blood-fx.ts),
 *  hide and stone grey grit, a ghost a pale cold flash and no sparks at all. */
export type ImpactSurface = 'flesh' | 'armor' | 'wood' | 'stone' | 'ethereal';
const SURFACE: Record<ImpactSurface, { sparks: number; speed: number; flash: number; core?: number; edge?: number; glint: boolean }> = {
  flesh: { sparks: 0.55, speed: 0.85, flash: 0.9, edge: 0xff5a2a, glint: false },
  armor: { sparks: 1.5, speed: 1.25, flash: 1.05, core: 0xffffff, edge: 0xffd27a, glint: true },
  wood: { sparks: 0.7, speed: 0.8, flash: 0.85, core: 0xfff0d0, edge: 0xc08a4a, glint: false },
  stone: { sparks: 0.9, speed: 0.9, flash: 0.9, core: 0xf2ece0, edge: 0x9a8e7a, glint: false },
  ethereal: { sparks: 0, speed: 1, flash: 1.25, core: 0xf2ffff, edge: 0x7fe0f0, glint: true },
};
/**
 * The look of one impact. `tier` 1..4 = weapon tier (bigger, brighter), `heavy` = a big target (sparks fly harder, the flash is larger), `weight` = the
 * weapon's heft (1 a sword, ~1.3 the Sea Lord's axe: a bigger flash, more and faster sparks). Low quality trims counts and drops the glint.
 * A parry, block or guard break is always steel on steel, whatever the body behind it.
 */
export function impactStyle(kind: ImpactKind, tier: number, heavy: boolean, quality: Quality, surface: ImpactSurface = 'flesh', weight = 1): ImpactStyle {
  const b = BASE[kind], t = Math.max(1, Math.min(4, Math.round(tier || 1))), q = quality === 'low' ? 0.5 : quality === 'medium' ? 0.8 : 1;
  const steel = kind === 'parry' || kind === 'block' || kind === 'break', sf = SURFACE[steel ? 'armor' : surface];
  const k = (1 + 0.08 * (t - 1)) * (heavy ? 1.25 : 1) * weight;
  const n = sf.sparks === 0 ? 0 : Math.max(3, Math.round(b.sparks * k * q * sf.sparks));
  return {
    kind, core: steel ? b.core : sf.core ?? b.core, edge: steel ? b.edge : sf.edge ?? b.edge, sparks: n, spread: b.spread, speed: b.speed * (heavy ? 1.15 : 1) * (1 + 0.04 * (t - 1)) * sf.speed * Math.sqrt(weight),
    ring: b.ring && (quality !== 'low' || kind === 'parry' || kind === 'break'), ringR: b.ringR * k, glint: b.glint && sf.glint && quality !== 'low', flash: b.flash * k * sf.flash,
  };
}

export interface Spark { vx: number; vy: number; vz: number; life: number; size: number }
/** `n` sparks fanned about the unit direction (dx, dz) (the way the blow travelled): speed 0.5..1 of `speed`, a little up. Deterministic from `seed`. */
export function sparkFan(n: number, dx: number, dz: number, spread: number, speed: number, seed: number): Spark[] {
  const l = Math.hypot(dx, dz) || 1, ux = dx / l, uz = dz / l, out: Spark[] = [];
  for (let i = 0; i < n; i++) {
    const a = (hash01(seed + i * 3) - 0.5) * 2 * spread, c = Math.cos(a), s = Math.sin(a), sp = speed * (0.5 + 0.5 * hash01(seed + i * 3 + 1));
    out.push({ vx: (ux * c - uz * s) * sp, vz: (ux * s + uz * c) * sp, vy: 0.6 + 2.2 * hash01(seed + i * 3 + 2), life: 0.25 + 0.3 * hash01(seed + i * 5 + 7), size: 0.05 + 0.07 * hash01(seed + i * 7 + 3) });
  }
  return out;
}

/** Camera shake (0..1) and hit-stop (s) for a blow the local player is part of. Hit-stop is tiny and hard-capped so chained hits never become a freeze. */
export const HITSTOP_CAP = 0.11;
export function impactFeel(kind: ImpactKind, tier: number, heavy: boolean): { shake: number; hitStop: number } {
  const t = Math.max(1, Math.min(4, Math.round(tier || 1))) - 1, h = heavy ? 0.04 : 0;
  const f = { hit: { shake: 0.26, hitStop: 0.04 }, crit: { shake: 0.42, hitStop: 0.08 }, kill: { shake: 0.46, hitStop: 0.08 }, parry: { shake: 0.34, hitStop: 0.1 }, block: { shake: 0.2, hitStop: 0 }, break: { shake: 0.5, hitStop: 0.1 } }[kind];
  return { shake: Math.min(0.7, f.shake + 0.015 * t + h), hitStop: Math.min(HITSTOP_CAP, f.hitStop + (f.hitStop > 0 ? 0.004 * t : 0)) };
}

/** Windup gather glow on the blade of a heavy finisher: 0..1 over the `lead` seconds before the cut starts, 0 outside. */
export function gatherK(clock: number, start: number, lead = 0.4): number { const u = (clock - (start - lead)) / lead; return u <= 0 || u >= 1.0 ? 0 : u * u; }
