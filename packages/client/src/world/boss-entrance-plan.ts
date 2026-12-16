// Pure timing (no THREE, no DOM) of a boss ENTRANCE: the rise of the Moonbound Oracle (2 s 'intro') and Fenrath's 4 s awakening. `u` runs 0..1 over the whole
// entrance; `awaken` is the fraction at which the peak lands (the howl / the moment she is fully risen): everything gathers smoothly up to it, the peak is one
// event (flash, rings, shake spike), and the aftermath settles with no pop. All curves are smoothstep-eased: nothing starts or stops with a jump.
const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const s01 = (x: number): number => { const t = clamp01(x); return t * t * (3 - 2 * t); };

export interface Entrance {
  /** 0..1 eased height of the rise (her climb out of the floor); 1 from the awakening on. */ rise: number;
  /** 0..1 body opacity: fully in by 35 % of the way to the awakening. */ fade: number;
  /** 0..1 eyes burning: ignite after the body has begun to appear, full at the awakening. */ eye: number;
  /** 0..1 the moonlight gathering (the charge-up swirl); 0 again once it has been released at the awakening. */ charge: number;
  /** 0..1 camera shake: a rumble that builds with the rise, spikes at the awakening and decays after it. */ shake: number;
  /** >= 1 extra body glow multiplier: swells into the awakening, settles back. */ glow: number;
  /** 0..1 how far into the entrance (the input, clamped). */ u: number;
}
export function entranceAt(u: number, awaken = 0.82): Entrance {
  const uu = clamp01(u), a = Math.min(0.98, Math.max(0.2, awaken)), pre = clamp01(uu / a), post = clamp01((uu - a) / (1 - a));
  const rumble = 0.05 + 0.4 * pre * pre * pre;                         // builds slowly, then quickly
  const spike = uu >= a ? 0.5 * s01(post / 0.15) * Math.pow(1 - post, 2) : 0;   // the awakening's blow: a quick swell (no pop), then it decays
  return {
    rise: s01(pre), fade: s01(pre / 0.35), eye: s01((pre - 0.3) / 0.7),
    charge: uu < a ? s01(pre) : 0,
    shake: Math.min(1, (uu < a ? rumble : 0.45 * (1 - s01(post)) + 0.05) + spike),
    glow: 1 + 0.9 * (uu < a ? s01(pre) * pre : (1 - s01(post))), u: uu,
  };
}
/** True on the one frame the entrance passes `at` (previous u < at <= u). */
export const crossed = (prevU: number, u: number, at: number): boolean => prevU < at && u >= at;

/** `count` moments (as fractions u of the entrance, ascending, all before the awakening) at which grit falls from the roof: sparse at first, faster toward the peak. */
export function gritTimes(count: number, awaken = 0.82, from = 0.12): number[] {
  const a = Math.min(0.98, Math.max(0.2, awaken));
  return Array.from({ length: Math.max(0, count) }, (_, i) => from + (a - from) * (1 - Math.pow(1 - (i + 1) / (count + 1), 1.7)));
}
