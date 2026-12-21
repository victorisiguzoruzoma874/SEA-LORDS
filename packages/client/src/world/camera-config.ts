// Configuration of the two camera rigs (on-foot over-the-shoulder, sailing chase) and the shared free-look state.
// The two configs are separate objects with separate copies: nothing in one rig reads or writes the other's settings.
// Pure data + tiny maths, no DOM and no three.js, so vitest drives it directly (camera-rigs.test.ts).

/** On-foot over-the-shoulder camera (Call of Duty / Fortnite / The Last of Us style). Metres and radians. */
export interface OtsConfig {
  /** Boom length behind the player's pivot (m). */
  distance: number;
  /** Zoom limits for the wheel / pinch (m). */
  minDistance: number; maxDistance: number;
  /** Pivot height above the feet (m): the player's upper body. */
  pivotHeight: number;
  /** Sideways offset of the camera toward the shoulder (m). */
  shoulderOffset: number;
  /** Extra camera height over the pivot (m): keeps the character in the lower part of the screen. */
  extraHeight: number;
  /** Resting look-down angle (rad). */
  pitch: number; minPitch: number; maxPitch: number;
  fov: number;
  /** Radians per pixel of mouse / drag. */
  sensitivity: number;
  /** Time constants (s): the pivot following the player, the shoulder swap, the free-look return, the arm shortening and recovering. */
  followTau: number; shoulderTau: number; returnTau: number; collideInTau: number; collideOutTau: number;
  /** Camera body radius against obstacles (m). */
  radius: number;
}

/** On-foot view presets (C cycles them): Close is the regular default, then Medium, then Far. Distance (m), resting look-down pitch (rad), extra camera height (m). */
export interface OtsView { label: string; distance: number; pitch: number; extraHeight: number; /** The spring arm never pulls the boom shorter than this (m), so a village or forest cannot squash Medium / Far back into Close. */ minBoom: number }
export const OTS_VIEWS: readonly OtsView[] = [
  { label: 'Close', distance: 3.4, pitch: 0.14, extraHeight: 0.28, minBoom: 0.35 },
  { label: 'Medium', distance: 6.5, pitch: 0.3, extraHeight: 0.9, minBoom: 5 },
  { label: 'Far', distance: 11.5, pitch: 0.5, extraHeight: 1.7, minBoom: 9 },
];

export const OTS_DEFAULTS: Readonly<OtsConfig> = {
  distance: 3.4, minDistance: 1.8, maxDistance: 14,
  pivotHeight: 1.55, shoulderOffset: 0.8, extraHeight: 0.28,
  pitch: 0.14, minPitch: -0.85, maxPitch: 1.15,
  fov: 62, sensitivity: 0.0042,
  followTau: 0.05, shoulderTau: 0.18, returnTau: 0.28, collideInTau: 0.035, collideOutTau: 0.4,
  radius: 0.55,
};

/** Sailing chase camera. The framing itself (distance, height, FOV, damping per state) is CAMERA_STATES in camera-states.ts and scales with the hull. */
export interface SailConfig {
  /** Radians per pixel of free-look. */
  sensitivityYaw: number; sensitivityPitch: number;
  /** Sideways shift of the look target, as a fraction of the hull's beam-ish unit (0 = ship centred). */
  horizontalOffset: number;
  /** Time constant (s) of the glide back behind the ship after free-look. */
  returnTau: number;
  /** Zoom range around the state's distance (×). */
  zoomTrim: number;
  /** Free-look vertical limits (rad above the horizon). */
  minPitch: number; maxPitch: number;
  /** Camera body clearance against islands / hulls (m). */
  clearance: number;
}

export const SAIL_DEFAULTS: Readonly<SailConfig> = {
  sensitivityYaw: 0.006, sensitivityPitch: 0.004, horizontalOffset: 0, returnTau: 0.45, zoomTrim: 1.6, minPitch: 0.06, maxPitch: 1.3, clearance: 1.0,
};

/** Each rig gets its own mutable copy. */
export const makeOtsConfig = (over: Partial<OtsConfig> = {}): OtsConfig => ({ ...OTS_DEFAULTS, ...over });
export const makeSailConfig = (over: Partial<SailConfig> = {}): SailConfig => ({ ...SAIL_DEFAULTS, ...over });

export const wrapPi = (a: number): number => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
export const damp = (dt: number, tau: number): number => 1 - Math.exp(-dt / Math.max(1e-4, tau));

/**
 * Free-look: while held, mouse motion turns the camera 360° around its subject independently of the body / ship; on release the offsets glide back to 0
 * (behind the subject). The input frame never includes these offsets, so free-looking does not change movement or steering.
 */
export class FreeLook {
  held = false;
  yaw = 0;
  pitch = 0;
  /** Is the camera away from its normal place (held, or still gliding back)? */
  get active(): boolean { return this.held || Math.abs(this.yaw) > 0.004 || Math.abs(this.pitch) > 0.004; }
  set(on: boolean): void { this.held = on; }
  look(dx: number, dy: number, sensYaw: number, sensPitch: number, pitchLimit = 1.2): void {
    if (!this.held) return;
    this.yaw = wrapPi(this.yaw - dx * sensYaw);
    this.pitch = Math.max(-pitchLimit, Math.min(pitchLimit, this.pitch + dy * sensPitch));
  }
  /** Glide back while released (shortest way round). */
  update(dt: number, returnTau: number): void {
    if (this.held) return;
    const k = damp(dt, returnTau);
    this.yaw -= this.yaw * k; this.pitch -= this.pitch * k;
    if (Math.abs(this.yaw) < 0.002) this.yaw = 0;
    if (Math.abs(this.pitch) < 0.002) this.pitch = 0;
  }
  reset(): void { this.held = false; this.yaw = 0; this.pitch = 0; }
}
