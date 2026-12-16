// Pure animation-blend helpers (no THREE, no DOM): the small pieces that make clip changes, movement states and hit reactions read as one continuous
// motion instead of pops. Shared by model-library (clip cross-fades), folk / model-character (stand-in poses), enemies-view (gait, anticipation, LOD).
// Everything is deterministic and allocation-free in its update paths.

const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const smooth01 = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

// ───────── cross-fades ─────────
/** The looping locomotion clips: they share a foot cycle, so a cross-fade between them starts the new clip at the same phase of the cycle. */
export const LOCOMOTION_CLIPS: ReadonlySet<string> = new Set(['Walk', 'Run', 'WalkLook']);

/**
 * Cross-fade length (s) between two clips: quick into a blow so the wind-up reads, softer out of it, a gentle ease between standing and walking,
 * brisk between walk and run (phase-matched), slow into looking about. Unknown pairs get 0.25 s.
 */
export function fadeFor(from: string | null, to: string): number {
  if (to === 'Attack') return 0.1;
  if (from === 'Attack') return 0.22;
  if (to === 'LookAround' || from === 'LookAround') return to === 'LookAround' ? 0.4 : 0.32;
  const loc = (n: string | null): boolean => !!n && LOCOMOTION_CLIPS.has(n);
  if (loc(from) && loc(to)) return 0.2;
  if (from === 'Idle' && loc(to)) return to === 'Run' ? 0.25 : 0.3;
  if (loc(from) && to === 'Idle') return from === 'Run' ? 0.4 : 0.35;
  return 0.25;
}

/** Time (s) in the incoming clip that matches the same phase of the cycle as `fromTime` in the outgoing one (both looping, durations > 0). */
export function phaseMatchedTime(fromTime: number, fromDur: number, toDur: number): number {
  if (!(fromDur > 0) || !(toDur > 0) || !Number.isFinite(fromTime)) return 0;
  const p = (((fromTime / fromDur) % 1) + 1) % 1;
  return p * toDur;
}

// ───────── critically damped scalar ─────────
/** A critically damped spring on one number: reaches its target without overshoot, continuous in value AND velocity (no kinks when the target changes). */
export class Damped {
  v = 0;
  constructor(public x = 0) {}
  /** Advance toward `target` with angular rate `omega` (1/s; ~10 settles in about 0.4 s). Exact for any dt. */
  update(target: number, omega: number, dt: number): number {
    if (!(dt > 0)) return this.x;
    const d = this.x - target, e = Math.exp(-omega * dt), c2 = this.v + omega * d;
    this.x = target + (d + c2 * dt) * e; this.v = (this.v - omega * c2 * dt) * e;
    return this.x;
  }
  snap(x: number): void { this.x = x; this.v = 0; }
}

// ───────── speed and gait ─────────
/**
 * Measured ground speed is noisy (a position lerp divided by dt): smooth it, and decide walk / run / idle with hysteresis so a body hovering near a
 * threshold does not flicker between clips. Thresholds in m/s: moving 0.35 in / 0.2 out, fast 3.3 in / 2.8 out.
 */
export class GaitFilter {
  speed = 0; moving = false; fast = false;
  update(raw: number, dt: number, tau = 0.12): void {
    const r = Number.isFinite(raw) ? Math.max(0, raw) : 0;
    this.speed += (r - this.speed) * (dt > 0 ? 1 - Math.exp(-dt / tau) : 0);
    this.moving = this.moving ? this.speed > 0.2 : this.speed > 0.35;
    this.fast = this.fast ? this.speed > 2.8 : this.speed > 3.3;
    if (!this.moving) this.fast = false;
  }
}

// ───────── anticipation and follow-through ─────────
/**
 * A fighter's body weight during an attack, along its facing: u = wind-up progress 0..1 (1 = the strike lands). He settles back onto the rear foot over the
 * first 70 % (0..1), holds, then drives forward into the blow (down to -0.45 at the strike). Returns -0.45..1: multiply by a metre amount and move him
 * BACK by it. Continuous at 0 (starts at 0) and at u = 1 (-0.45, where `followThrough` takes over).
 */
export function anticipation(u: number): number {
  const p = clamp(u, 0, 1);
  if (p < 0.7) return smooth01(p / 0.7);
  return 1 - 1.45 * smooth01((p - 0.7) / 0.3);
}
/** After the strike: the forward drive (-0.45) eases back to rest with a slight overshoot-free exponential; `age` seconds since the strike. Returns -0.45..0. */
export function followThrough(age: number): number { return age <= 0 ? -0.45 : -0.45 * Math.exp(-age * 7) * (1 - smooth01(age / 0.7)); }

/**
 * The lean of a staggered body: rocks back fast (first 30 %), returns, then a small forward rebound (about 5 % of the lean) before it settles, instead of
 * stopping dead at upright. 0 at both ends, continuous. `age` / `dur` as hit-fx-plan's staggerCurve.
 */
export function staggerLean(age: number, dur: number): number {
  const p = age / dur; if (p <= 0 || p >= 1) return 0;
  if (p < 0.3) { const q = p / 0.3; return 1 - Math.pow(1 - q, 3); }
  const q = (p - 0.3) / 0.7;
  return (1 - smooth01(q)) - 0.5 * Math.sin(Math.PI * q) * smooth01((q - 0.35) / 0.65);
}

// ───────── animation level of detail ─────────
/**
 * How often a character's animation needs its full update: every frame close up (and whenever something is happening to it), every 2nd frame at a
 * middle distance, every 3rd far away. The time that passed is accumulated and handed over, so it never plays slow.
 */
export function animStride(distance: number, busy: boolean): 1 | 2 | 3 {
  if (busy || !(distance > 40)) return 1;
  return distance > 85 ? 3 : 2;
}
/** True when a character in frame-slot `slot` (a stable small integer) is due this `frame`. */
export const animDue = (frame: number, slot: number, stride: number): boolean => stride <= 1 || (frame + slot) % stride === 0;
