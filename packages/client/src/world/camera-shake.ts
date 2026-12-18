// A tiny world-space shake bus: any system (the Mound's eruption, a boss slam, a quake) reports how hard the camera should shake
// RIGHT NOW (trauma 0..1, already attenuated by distance) under its own key; camerafx.ts (CameraFx.update) folds the strongest
// live source into its own trauma every frame, so the shake composes with the combat shake, respects prefers-reduced-motion
// (CameraFx.apply does nothing when reduced) and is removed again after render. Sources expire on their own if a system stops
// reporting (it never leaves the camera stuck shaking).

/** How long (s) a reported level stays alive without a refresh. */
export const SHAKE_TTL = 0.25;

/** Trauma (0..1) at distance `d` (m) from the source: full inside `near`, zero beyond `far`, smooth between. */
export function shakeFalloff(d: number, near = 30, far = 220): number {
  if (d <= near) return 1;
  if (d >= far) return 0;
  const t = 1 - (d - near) / (far - near);
  return t * t;
}

export class ShakeBus {
  private src = new Map<string, { level: number; at: number; freq: number }>();
  private now = 0;
  private topFreq = 1;
  /**
   * Report a source's current level (0..1). Call every frame while it is shaking. `freq` is its pattern (combat-feel.ts SHAKE_FREQ): 1 = the
   * standard jolt, higher = a quick buzz, lower = a deep rumble.
   */
  set(key: string, level: number, freq = 1): void {
    if (level <= 0.001) { this.src.delete(key); return; }
    const s = this.src.get(key);
    if (s) { s.level = Math.min(1, level); s.at = this.now; s.freq = freq; } else this.src.set(key, { level: Math.min(1, level), at: this.now, freq });
  }
  /** Advance the clock (CameraFx.update does this) and return the strongest live level. */
  level(dt: number): number {
    this.now += dt;
    let m = 0, f = 1;
    for (const [k, s] of this.src) { if (this.now - s.at > SHAKE_TTL) { this.src.delete(k); continue; } if (s.level > m) { m = s.level; f = s.freq; } }
    this.topFreq = f;
    return m;
  }
  /** The pattern frequency of the strongest source at the last level() call. */
  freq(): number { return this.topFreq; }
  clear(): void { this.src.clear(); }
}

/** The one bus of the world. */
export const worldShake = new ShakeBus();

/**
 * Field-of-view punches (degrees; negative = zoom in, the punch-in of a heavy blow or a finisher; positive = widen, the recoil of a big hit taken).
 * Any system adds one; CameraFx.update drains them into its FOV kick, which springs back on its own, so a punch never sticks and composes
 * with the ship's cannon kicks. Ignored under prefers-reduced-motion like every other camera effect.
 */
export class PunchBus {
  private q = 0;
  /** Add a punch (deg). Several in one frame add up, capped so a flurry stays a nudge. */
  punch(deg: number): void { if (Number.isFinite(deg)) this.q = Math.max(-3, Math.min(3, this.q + deg)); }
  /** Take what has been queued since the last call. */
  drain(): number { const d = this.q; this.q = 0; return d; }
}
export const cameraPunch = new PunchBus();
