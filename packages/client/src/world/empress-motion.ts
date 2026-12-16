// Pure helpers for the Moonbound Oracle's (the Blackwing Empress's) look (empress-view.ts): size, hover height, the ghost-like float, how fast the flap blend may
// change, and the planner that turns `isl_boss` events into glowing-light effects. No three.js, no state: all of it is unit tested.

/** How big she is. 1 = the 2.6 m figure the boss was first specified at; 2.3 = a towering ~6 m body and a wingspan of ~15 m when the wings are open.
 *  Must match ORACLE_HEIGHT in scripts/build-oracle.mjs (the model itself is built at this size, in metres). */
export const EMPRESS_SCALE = 2.3;
export const EMPRESS_HEIGHT = 2.6 * EMPRESS_SCALE;
/** Wingspan with the wings open (cast pose), metres. */
export const EMPRESS_WINGSPAN = 15;
/** Arena radius the wings must never reach (the cave's arena is 34 m). */
export const ARENA_WALL_MARGIN = 3;

const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const smooth01 = (x: number): number => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/** Height of her hem above the floor: floats like the ghosts (low), but her crown stays at least `clearance` m under the roof. */
export function hoverHeight(roofGap: number, clearance = 3): number {
  const want = 1.0 * EMPRESS_SCALE;                          // ghosts float 1.0..1.6 m; she is 2.3 times as big
  return clamp(Math.min(want, roofGap - EMPRESS_HEIGHT - clearance - 0.5 * EMPRESS_SCALE), 0.6, 8);
}

export interface Float { x: number; z: number; y: number; vx: number; vz: number; pitch: number; roll: number }
/** Her float at time t: a slow vertical bob, a small lazy lissajous drift (at most `drift` m from the anchor) and a lean into the drift. Pure and periodic-ish. */
export function empressFloat(t: number, drift = 4, out: Float = { x: 0, z: 0, y: 0, vx: 0, vz: 0, pitch: 0, roll: 0 }): Float {
  const a = 0.14 * t, b = 0.22 * t + 1.1;
  out.x = drift * (0.6 * Math.sin(a) + 0.4 * Math.sin(2.3 * a + 0.7));
  out.z = drift * (0.6 * Math.sin(b) + 0.4 * Math.sin(1.7 * b + 2.1));
  out.vx = drift * (0.6 * 0.14 * Math.cos(a) + 0.4 * 2.3 * 0.14 * Math.cos(2.3 * a + 0.7));
  out.vz = drift * (0.6 * 0.22 * Math.cos(b) + 0.4 * 1.7 * 0.22 * Math.cos(1.7 * b + 2.1));
  out.y = 0.35 * EMPRESS_SCALE * Math.sin(TAU * t / 5.2) * 0.5 + 0.1 * EMPRESS_SCALE * Math.sin(TAU * t / 3.1 + 1);
  out.pitch = clamp(0.012 * out.vz, -0.08, 0.08) + 0.02 * Math.sin(0.5 * t);
  out.roll = clamp(-0.012 * out.vx, -0.08, 0.08);
  return out;
}
/** Largest |offset| the float can ever have from its anchor (m). */
export const floatReach = (drift = 4): number => drift * 1.0 + 0.0;

/** Move `v` toward `target` no faster than `rate` per second (never snaps). */
export function approach(v: number, target: number, rate: number, dt: number): number {
  const d = target - v, step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? target : v + Math.sign(d) * step;
}
/** Turn `yaw` toward `target` (shortest way) no faster than `rate` rad/s. */
export function turnToward(yaw: number, target: number, rate: number, dt: number): number {
  let d = (target - yaw) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU;
  const step = rate * Math.max(0, dt);
  return Math.abs(d) <= step ? yaw + d : yaw + Math.sign(d) * step;
}
/** The flap weight she idles at: wanders slowly between a lazy beat and a stronger one. */
export const idleFlapWeight = (t: number): number => 0.45 + 0.25 * Math.sin(TAU * t / 17) + 0.08 * Math.sin(TAU * t / 6.3);
/** Weights of the three clips for a flap blend `wf` (0..1) and a cast envelope `cw` (0..1): they always sum to 1. */
export function clipWeights(wf: number, cw: number): { hover: number; flap: number; cast: number } {
  const c = clamp(cw, 0, 1), f = clamp(wf, 0, 1);
  return { hover: (1 - c) * (1 - f), flap: (1 - c) * f, cast: c };
}
/** Envelope of the one-shot cast clip: eases in over `edge` s, holds, eases out. */
export function castEnvelope(tc: number, duration: number, edge = 0.4): number { return smooth01(tc / edge) * (1 - smooth01((tc - (duration - edge)) / edge)); }

// ───────── boss events -> light effects ─────────
export interface MarkLike { x: number; z: number }
export type BossEventLike =
  | { t: 'telegraph'; attack: string; seconds: number; radius: number; marks?: MarkLike[]; rMark?: number; landing?: { x: number; z: number; radius: number } }
  | { t: 'strike'; attack: string; radius: number; marks?: MarkLike[]; rMark?: number; landing?: { x: number; z: number; radius: number; damage?: number } }
  | { t: 'phase'; phase: number }
  | { t: 'defeated' };
export interface Sigil { x: number; z: number; r: number; seconds: number; hand: 0 | 1; /** A light orb rises from her hand to this sigil (false for the feather volley). */ orb: boolean }
export interface FxPlan {
  /** Play the cast clip. */ cast: boolean;
  /** Ground sigils (growing during the telegraph; each also names the hand that raises its orb). */ sigils: Sigil[];
  /** Orbs fly to the sigils now and burst. */ strike: boolean;
  /** A charging core / shock ring of this radius (m) over `seconds`. */ nova: { radius: number; seconds: number } | null;
  /** Flap harder for this long (s). */ flapBoost: number;
  /** She shudders, folds and dissolves. */ defeat: boolean;
  /** The marks the strike lands on (same as the sigils). */ marks: MarkLike[];
  /** The strike is a volley of moon shards flying along the marks (not orbs). */ feathers: boolean;
  /** The staff slam winds up: she floats to `landing` and raises the staff for `seconds`. */ slam: { x: number; z: number; radius: number; seconds: number } | null;
  /** The staff comes down on `landing` now: the shock, the light, the shake. */ slamStrike: { x: number; z: number; radius: number } | null;
}
const NONE: FxPlan = { cast: false, sigils: [], strike: false, nova: null, flapBoost: 0, defeat: false, marks: [], feathers: false, slam: null, slamStrike: null };
/** Her signature move: she drifts down on the nearest player and drives the crescent staff into the floor round them. */
export const SLAM_ATTACK = 'staff_slam';
/** The ranged skill: moon shards fan out along crack lines from her. */
export const FEATHER_ATTACK = 'feather_volley';
export function planBossEvent(ev: BossEventLike | null): FxPlan {
  if (!ev) return { ...NONE };
  if (ev.t === 'defeated') return { ...NONE, defeat: true };
  if (ev.t === 'phase') return { ...NONE, cast: true, flapBoost: 2 };
  if (ev.t === 'pos' as string) return { ...NONE };
  if (ev.t === 'telegraph') {
    if (ev.attack === 'intro') return { ...NONE, flapBoost: Math.max(2, ev.seconds) };
    const marks = ev.marks ?? [];
    const sigils = marks.map((m, i): Sigil => ({ x: m.x, z: m.z, r: ev.rMark ?? ev.radius, seconds: ev.seconds, hand: (i % 2) as 0 | 1, orb: ev.attack !== FEATHER_ATTACK && ev.attack !== SLAM_ATTACK }));
    if (ev.attack === SLAM_ATTACK && ev.landing) return { ...NONE, sigils, marks, slam: { x: ev.landing.x, z: ev.landing.z, radius: ev.landing.radius, seconds: ev.seconds } };
    if (!marks.length && ev.radius > 0) return { ...NONE, cast: true, nova: { radius: ev.radius, seconds: ev.seconds }, flapBoost: ev.seconds };
    return { ...NONE, cast: true, sigils, marks, flapBoost: ev.seconds, feathers: ev.attack === FEATHER_ATTACK };
  }
  // strike
  if (!ev.marks?.length && ev.radius > 0) return { ...NONE, strike: true, nova: { radius: ev.radius, seconds: 0 } };
  if (ev.attack === SLAM_ATTACK) return { ...NONE, strike: true, marks: ev.marks ?? [], slamStrike: ev.landing ? { x: ev.landing.x, z: ev.landing.z, radius: ev.landing.radius } : null };
  return { ...NONE, strike: true, marks: ev.marks ?? [], feathers: ev.attack === FEATHER_ATTACK };
}

// ───────── the staff slam, as a pose ─────────
/** What the slam does to her body at `t` s into a telegraph of `seconds` (and `since` s after the blow): all smooth, all pure. */
export interface SlamPose {
  /** 0..1 how far she has floated from where the server keeps her to the spot where the staff will land. */ slide: number;
  /** Extra height (m) over her normal hover. */ lift: number;
  /** Lean (rad): negative = back, the staff raised; positive = forward, the blow. */ pitch: number;
  /** Sideways lean (rad). */ roll: number;
  /** 0..1.8 how brightly the moon-light on her robe and staff burns. */ glow: number;
  /** 0..1 how hard the robe hem streams. */ ripple: number;
  /** 0..1 the wind-up has reached its peak and the staff is about to fall (the shake of the cloth, the light gathers). */ charge: number;
}
export const SLAM_REST: SlamPose = { slide: 0, lift: 0, pitch: 0, roll: 0, glow: 0.55, ripple: 0.7, charge: 0 };
const GLIDE_END = 0.6, PEAK_END = 0.88;   // fractions of the telegraph: glide in, hold and gather, then the fall
/** Telegraph phase: floats down on the target (slide, rising and leaning back), gathers at the top, then the staff falls and lands exactly at `seconds`. */
export function slamWind(t: number, seconds: number): SlamPose {
  const u = clamp(t / Math.max(0.2, seconds), 0, 1);
  const glide = smooth01(u / GLIDE_END);
  const gather = smooth01((u - GLIDE_END) / (PEAK_END - GLIDE_END));
  const fall = clamp((u - PEAK_END) / (1 - PEAK_END), 0, 1), drop = fall * fall * fall;   // accelerating: the blow
  const lift = (1.2 * glide + 1.7 * gather) * (1 - drop) - 2.0 * drop;
  const pitch = -0.1 * glide * (1 - drop) - 0.42 * gather * (1 - drop) + 0.34 * drop;
  return { slide: glide, lift, pitch, roll: 0.05 * Math.sin(u * 14) * gather * (1 - fall), glow: 0.8 + 0.7 * glide + 0.5 * gather, ripple: 0.85 + 0.6 * gather, charge: gather * (1 - drop) };
}
/** After the blow: she holds the pose a moment (the staff driven in), then floats back up and back to where the server keeps her over the recovery. */
export function slamRecover(since: number, recover = 2.4): SlamPose {
  const hold = 0.35, k = smooth01((since - hold) / Math.max(0.5, recover - hold));
  const kick = Math.exp(-since * 5);   // the recoil: the body rebounds off the floor
  return { slide: 1 - smooth01((since - hold * 0.5) / Math.max(0.5, recover * 0.65)), lift: -2.0 * (1 - k) + 0.5 * kick * Math.sin(since * 11), pitch: 0.34 * (1 - k) - 0.1 * kick, roll: 0, glow: 0.55 + 1.5 * Math.exp(-since * 2.2), ripple: 0.7 + 1.0 * Math.exp(-since * 1.6), charge: 0 };
}

/** Position of an orb (x, y, z) through its life. stage 'rise' u 0..1: hand -> hover point; 'hold': wobbles at the hover point; 'fly' u 0..1: hover point -> mark along an arc. Continuous at the joins. */
export type V3 = [number, number, number];
export function orbPosition(stage: 'rise' | 'hold' | 'fly', u: number, hand: V3, hover: V3, mark: V3, t = 0): V3 {
  const k = clamp(u, 0, 1);
  if (stage === 'rise') { const e = smooth01(k); return [hand[0] + (hover[0] - hand[0]) * e, hand[1] + (hover[1] - hand[1]) * e, hand[2] + (hover[2] - hand[2]) * e]; }
  if (stage === 'hold') { const w = 0.35 * EMPRESS_SCALE * 0.3; return [hover[0] + w * Math.sin(2.1 * t) * 0.5, hover[1] + w * Math.sin(1.7 * t), hover[2] + w * Math.sin(1.9 * t) * 0.5]; }
  const e = k * k * (3 - 2 * k), arc = Math.sin(Math.PI * k) * 1.5 * (1 - k);
  return [hover[0] + (mark[0] - hover[0]) * e, hover[1] + (mark[1] - hover[1]) * e + arc, hover[2] + (mark[2] - hover[2]) * e];
}

// ───────── feather volley (her ranged skill) ─────────
export interface FeatherFlight { from: V3; to: V3; /** seconds after the strike at which it leaves */ delay: number; /** flight time (s) */ dur: number; /** apex of the arc above the straight line (m) */ arc: number; line: number }
/**
 * The black feathers of a volley: the marks are grouped into the (1 or 2) lines they fan out along from `origin` (by bearing), and each mark gets a feather
 * flying from `launch` to it, the nearest first, all landing inside `spread` s of one another (so the whole volley is down within ~0.5 s of the strike).
 */
export function featherFlights(origin: MarkLike, launch: V3, marks: readonly MarkLike[], floorY: number, flight = 0.3, spread = 0.2): FeatherFlight[] {
  const bear = (m: MarkLike): number => Math.atan2(m.x - origin.x, m.z - origin.z);
  const lines: { a: number; ms: MarkLike[] }[] = [];
  for (const m of marks) {
    const a = bear(m), l = lines.find(q => Math.abs(Math.atan2(Math.sin(q.a - a), Math.cos(q.a - a))) < 0.3);
    if (l) l.ms.push(m); else lines.push({ a, ms: [m] });
  }
  const out: FeatherFlight[] = [];
  lines.forEach((l, li) => {
    const ms = l.ms.slice().sort((p, q) => Math.hypot(p.x - origin.x, p.z - origin.z) - Math.hypot(q.x - origin.x, q.z - origin.z));
    ms.forEach((m, i) => out.push({ from: launch, to: [m.x, floorY + 0.5, m.z], delay: ms.length <= 1 ? 0 : (i / (ms.length - 1)) * spread, dur: flight + 0.015 * i, arc: 1.2 + 0.4 * (li % 2), line: li }));
  });
  return out;
}
/** Position of a feather `u` (0..1) through its flight: a shallow arc, tilting down into the floor. */
export function featherAt(f: FeatherFlight, u: number): V3 {
  const k = clamp(u, 0, 1), e = k * k * (3 - 2 * k) * 0.35 + k * 0.65;
  return [f.from[0] + (f.to[0] - f.from[0]) * e, f.from[1] + (f.to[1] - f.from[1]) * e + f.arc * 4 * k * (1 - k), f.from[2] + (f.to[2] - f.from[2]) * e];
}
/** Envelope (0..1) of the feather spike left in the floor `age` s after the impact: shoots up in 0.12 s, holds, sinks away. */
export function spikeEnvelope(age: number, hold = 0.35, sink = 0.3): number { return smooth01(age / 0.12) * (1 - smooth01((age - 0.12 - hold) / sink)); }
/** Pace of the follow: lean of the body into a walk / hover-glide (rad) and the extra wing-beat share, from ground speed. */
export const moveLean = (speed: number): number => 0.2 * clamp(speed / 3.5, 0, 1);
export const moveFlap = (speed: number): number => 0.35 * clamp(speed / 3.5, 0, 1);

/** The moon-shard volley as the kit flies it: bolt i of n lands `stagger` s after the one before and the LAST lands exactly at the strike (`seconds` into the telegraph),
 *  so the shards leave during the wind-up, never before 0.05 s, and arrive as the server's damage does. */
export function shardTimeline(seconds: number, n: number, dur = 0.5, stagger = 0.05): { delay: number; dur: number }[] {
  return Array.from({ length: Math.max(0, n) }, (_, i) => {
    const land = Math.max(0.12, seconds - (n - 1 - i) * stagger), delay = Math.max(0.05, land - dur);
    return { delay, dur: Math.max(0.12, land - delay) };
  });
}
