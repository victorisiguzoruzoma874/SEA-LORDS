// Pure planning (no THREE, no DOM) for the shared boss VFX kit (boss-fx.ts): where the motes of a charge-up swirl, how a projectile's trail samples fade,
// how big an impact is per quality, and the "hot gold" colour ramp every boss ranged skill shares (white-gold core -> the boss's own colour -> dark edge).
// Everything is deterministic (seeded by an integer) so tests and replays agree.
import type { Quality } from '../state/store';

export type V3 = readonly [number, number, number];

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number): number => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Deterministic 0..1 hash of an integer / float seed. */
export function hash01(n: number): number { const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); }

/** One palette: `core` is the white-hot centre (gold-white by default), `mid` the boss's colour, `edge` the dim outer glow / trail tail. 0xRRGGBB. */
export interface FxPalette { core: number; mid: number; edge: number }
export const GOLD_CORE = 0xfff0b8;
/** The palette of a boss: its own `mid` and `edge`, always with a hot gold-white core. */
export const palette = (mid: number, edge: number, core = GOLD_CORE): FxPalette => ({ core, mid, edge });
export const PALETTES = {
  acid: palette(0x9be83a, 0x2f6a12, 0xf4ffb0),
  boulder: palette(0xffb347, 0x6b4520, 0xfff0c8),
  moon: palette(0x9ec4ff, 0x3a4fd0, 0xfff4cc),
  lunar: palette(0xc8e0ff, 0x6a50ff, 0xfff4cc),
  rage: palette(0xff4a1c, 0x7a0e08, 0xffe0a0),
  powder: palette(0xffa030, 0x5a2a10, 0xfff2c0),
} as const;

/** Mix two 0xRRGGBB colours (k 0 = a, 1 = b). */
export function mixHex(a: number, b: number, k: number): number {
  const t = clamp01(k), ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255, br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * t) << 16) | (Math.round(ag + (bg - ag) * t) << 8) | Math.round(ab + (bb - ab) * t);
}
/** The colour of a flame at heat 1 (white-gold) down to 0 (the dim edge): core -> mid over the top half, mid -> edge over the bottom half. */
export function heatColor(p: FxPalette, heat: number): number {
  const h = clamp01(heat);
  return h >= 0.5 ? mixHex(p.mid, p.core, (h - 0.5) * 2) : mixHex(p.edge, p.mid, h * 2);
}

/** Pool sizes and detail by quality. */
export interface FxTier { bolts: number; trail: number; motes: number; sparks: number; flashes: number; rings: number; scorch: number; glints: number }
export const FX_TIERS: Record<Quality, FxTier> = {
  low: { bolts: 4, trail: 5, motes: 8, sparks: 24, flashes: 3, rings: 3, scorch: 2, glints: 0 },
  medium: { bolts: 7, trail: 9, motes: 14, sparks: 56, flashes: 5, rings: 5, scorch: 4, glints: 6 },
  high: { bolts: 10, trail: 13, motes: 22, sparks: 110, flashes: 8, rings: 8, scorch: 6, glints: 12 },
};

/** A charge-up: `n` motes spiral in from `radius` to the core while it swells. Position of mote i at charge progress `k` (0..1) and clock `t`, relative to the core. */
export function moteAt(i: number, n: number, t: number, k: number, radius: number, seed = 1): { x: number; y: number; z: number; a: number; s: number } {
  const phase = ((t * (0.9 + 0.5 * k) + i / n + hash01(seed + i) * 0.37) % 1 + 1) % 1;   // 0 = far out, 1 = swallowed by the core
  const r = radius * Math.pow(1 - phase, 1.6) * (0.55 + 0.45 * hash01(seed * 3 + i * 7));
  const ang = (i / n) * Math.PI * 2 * 3 + t * (2.2 + 2 * k) + hash01(seed + i * 5) * 6.283;
  const elev = (hash01(seed + i * 11) - 0.5) * 2.2;   // a loose sphere, not a flat disc
  const ce = Math.cos(elev);
  return { x: Math.cos(ang) * r * ce, y: Math.sin(elev) * r * 0.9, z: Math.sin(ang) * r * ce, a: Math.sin(phase * Math.PI) * clamp01(0.25 + k), s: 0.5 + 0.5 * phase };
}
/** Size multiplier of the charge core: swells with k, a quick throb in the last third (the "about to fire" tell). */
export function chargeSwell(k: number, t: number): number { const kk = clamp01(k); return (0.25 + 0.75 * Math.pow(kk, 0.8)) * (1 + (kk > 0.66 ? 0.12 * Math.sin(t * 38) : 0)); }

/** Trail sample `j` of `n` behind a bolt: how far back along its path (s) and its size / alpha falloff. */
export function trailFall(j: number, n: number): { back: number; size: number; alpha: number } {
  const u = (j + 1) / (n + 1);
  return { back: u * 0.28, size: 1 - 0.75 * u, alpha: Math.pow(1 - u, 1.4) };
}

/** Impact detail: spark and ring counts scale with the boss's `power` (0.5 small .. 2 huge) and quality. */
export function impactPlan(power: number, tier: FxTier): { sparks: number; rings: number; glints: number; flashSize: number; ringR: number; scorchR: number } {
  const p = Math.max(0.3, Math.min(2.5, power));
  return {
    sparks: Math.max(4, Math.min(tier.sparks >> 1, Math.round(10 + 14 * p))),
    rings: p >= 1.2 ? Math.min(2, tier.rings) : 1,
    glints: Math.min(tier.glints, Math.round(2 + 3 * p)),
    flashSize: 1.6 + 2.6 * p, ringR: 1.4 + 2.4 * p, scorchR: 0.9 + 1.5 * p,
  };
}

/** When a bolt should leave so it lands exactly at the strike: `strikeAt` s from now, flight `dur`, never earlier than `minLead` after the telegraph began. */
export function launchDelay(strikeAt: number, dur: number, minLead = 0.12): number { return Math.max(minLead, strikeAt - dur); }

/** Splits a volley of `n` bolts into staggered launches so they arrive in a fan rather than all at once; returns launch delays (s), at most `spread`. */
export function volleyDelays(n: number, spread: number, seed = 1): number[] {
  if (n <= 1) return [0];
  return Array.from({ length: n }, (_, i) => (i / (n - 1)) * spread * (0.85 + 0.15 * hash01(seed + i)));
}
