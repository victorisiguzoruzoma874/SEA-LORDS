// Secondary motion for walking characters (pure maths, no three.js, no DOM; unit-tested in secondary-motion.test.ts).
//  * EXERTION: how hard the body has been working. It rises slowly while the character walks briskly or runs and falls slowly afterwards, so a character that
//    has just sprinted stands there breathing hard for several seconds, and the breath quickens smoothly (the phase is integrated, so a change of rate never jumps).
//  * FOLLOW-THROUGH: under-damped springs that make the head, torso and arms lag behind the body's acceleration and turning and then overshoot and settle: the head nods
//    forward when the walker stops and drifts back when he starts, the torso trails the hips in a turn, the arms trail behind a start. Nothing snaps: the springs are
//    integrated in small fixed sub-steps, so they stay stable for any frame time.
// Everything is additive and bounded (the *_MAX ceilings), allocation-free in the update paths, and deterministic.

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
const sstep = (e0: number, e1: number, x: number): number => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

// ───────── exertion and breathing ─────────

/** The exertion a steady ground speed (m/s) works toward: nothing below a stroll, a little at a brisk walk, everything at a hard run. */
export function exertionTarget(speed: number): number {
  const s = Math.max(0, speed);
  return 0.3 * sstep(1.3, 2.4, s) + 0.7 * sstep(3.0, 5.0, s);
}
/** Exertion builds over about 5 s and drains over about 9 s (rates in 1/s). */
export const EXERTION_RISE = 0.2, EXERTION_FALL = 0.11;
/** One step of the exertion state (0..1). Exponential approach, never overshoots. */
export function stepExertion(ex: number, speed: number, dt: number): number {
  const tgt = exertionTarget(speed), rate = tgt > ex ? EXERTION_RISE : EXERTION_FALL;
  return ex + (tgt - ex) * (1 - Math.exp(-rate * Math.max(0, Math.min(dt, 0.25))));
}
/** Breaths per second: calm at 0.22 Hz, panting at 0.85 Hz. */
export const breathHz = (ex: number): number => 0.22 + 0.63 * clamp(ex, 0, 1);
/** EXTRA chest pitch amplitude (rad) from exertion; zero at rest, so the idle pose's own calm breathing is not doubled. */
export const BREATH_EXTRA_MAX = 0.07;
export const breathExtra = (ex: number): number => BREATH_EXTRA_MAX * sstep(0.04, 1, ex);

/** A breath wave with a phase that is integrated from the current rate: quicker inhale, slower exhale, continuous when the rate changes. */
export class Breather {
  phase: number;
  constructor(seed = 0) { this.phase = ((seed * 0.6180339887) % 1 + 1) % 1; }
  /** Advance by dt at exertion `ex`; returns the wave, about -1..1. */
  step(dt: number, ex: number): number {
    this.phase += breathHz(ex) * Math.max(0, Math.min(dt, 0.25));
    this.phase -= Math.floor(this.phase);
    const w = this.phase * TAU;
    return Math.sin(w + 0.45 * Math.sin(w));
  }
}

// ───────── follow-through springs ─────────

/** An under-damped spring: omega = natural frequency (rad/s), zeta = damping ratio (< 1 overshoots). Sub-stepped for stability at any dt. */
export class Spring {
  x = 0; v = 0;
  step(target: number, omega: number, zeta: number, dt: number): number {
    dt = Math.max(0, Math.min(dt, 0.1));
    const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
    for (let i = 0; i < n; i++) {
      const a = omega * omega * (target - this.x) - 2 * zeta * omega * this.v;
      this.v += a * h; this.x += this.v * h;   // semi-implicit Euler: stable for omega * h << 1
    }
    return this.x;
  }
  reset(x = 0): void { this.x = x; this.v = 0; }
}

/** Ceilings (rad, or m for the IK hand offset) of each follow-through output. */
export const FOLLOW_MAX = { headPitch: 0.1, chestYaw: 0.16, headRoll: 0.07, arm: 0.22, handZ: 0.1 } as const;

export class FollowThrough {
  headPitch = 0; chestYaw = 0; headRoll = 0; arm = 0; handZ = 0;
  private sHead = new Spring(); private sChest = new Spring(); private sRoll = new Spring(); private sArm = new Spring();
  /**
   * `accel` forward acceleration (m/s²), `yawRate` rad/s (+ = toward the character's left), `speed` m/s. Outputs (additive):
   *  headPitch  (+ = nods forward/down): the head lags a start (tips back) and falls forward on a stop, overshooting a little;
   *  chestYaw   the torso trails the hips in a turn;  headRoll the head tilts a little into a turn after the body;
   *  arm / handZ the arms trail behind a start (FK upper-arm x, + = back; IK hand offset z is -handZ).
   */
  step(accel: number, yawRate: number, speed: number, dt: number): this {
    const a = clamp(accel, -12, 12), yr = clamp(yawRate, -6, 6), mv = sstep(0, 0.6, speed) * 0.6 + 0.4;   // a little life even at a stand (a stop's settle)
    this.headPitch = clamp(this.sHead.step(clamp(-0.011 * a, -FOLLOW_MAX.headPitch, FOLLOW_MAX.headPitch), 12, 0.42, dt), -FOLLOW_MAX.headPitch * 1.5, FOLLOW_MAX.headPitch * 1.5);
    this.chestYaw = clamp(this.sChest.step(clamp(-0.035 * yr, -FOLLOW_MAX.chestYaw, FOLLOW_MAX.chestYaw) * mv, 9, 0.55, dt), -FOLLOW_MAX.chestYaw * 1.4, FOLLOW_MAX.chestYaw * 1.4);
    this.headRoll = clamp(this.sRoll.step(clamp(-0.02 * yr, -FOLLOW_MAX.headRoll, FOLLOW_MAX.headRoll) * mv, 8, 0.5, dt), -FOLLOW_MAX.headRoll * 1.4, FOLLOW_MAX.headRoll * 1.4);
    this.arm = clamp(this.sArm.step(clamp(0.022 * a, -FOLLOW_MAX.arm, FOLLOW_MAX.arm), 10, 0.38, dt), -FOLLOW_MAX.arm * 1.5, FOLLOW_MAX.arm * 1.5);
    this.handZ = this.arm / FOLLOW_MAX.arm * FOLLOW_MAX.handZ;
    return this;
  }
  reset(): void { this.sHead.reset(); this.sChest.reset(); this.sRoll.reset(); this.sArm.reset(); this.headPitch = this.chestYaw = this.headRoll = this.arm = this.handZ = 0; }
}
