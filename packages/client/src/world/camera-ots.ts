// On-foot camera: over-the-shoulder third person with free-look orbit and a spring arm (docs/CAMERA-SYSTEMS.md).
// The camera sits behind and above the player's upper body, shifted toward one shoulder, looking straight ahead so the character reads in the
// lower-left of the screen and the middle stays clear. Mouse / drag turns the view (the movement frame follows it); holding Left Alt free-looks
// around the body without turning it. A spring arm shortens the boom the moment something is in the way and restores it slowly.
// No allocations per frame: every vector is a field. Pure maths (no DOM, no three.js), pose out through `pos` / `look`.
import { type OtsConfig, type OtsView, OTS_VIEWS, FreeLook, makeOtsConfig, damp, wrapPi } from './camera-config';

export interface OtsEnv {
  /** Ground height under (x, z). */
  groundY(x: number, z: number): number;
  /** Is the point inside a building / tree / rock / fence? (2D footprint test, only called along the boom.) */
  blocked(x: number, y: number, z: number): boolean;
}

export interface V3 { x: number; y: number; z: number }
const SAMPLES = 6;

export class OtsCameraRig {
  readonly cfg: OtsConfig;
  readonly free = new FreeLook();
  /** Resulting pose: camera position and the point it looks at. */
  readonly pos: V3 = { x: 0, y: 0, z: 0 };
  readonly look: V3 = { x: 0, y: 0, z: 1 };
  /** Boom yaw (the movement frame) and look-down pitch. Looking direction XZ is (-sin yaw, -cos yaw), as in CameraRig. */
  yaw = 0;
  pitch: number;
  /** +1 right shoulder, -1 left (animated through `side`). */
  shoulder: 1 | -1 = 1;
  private side = 1;
  /** Index into OTS_VIEWS (0 Close, 1 Medium, 2 Far) and the smoothed extra camera height that follows the chosen view. */
  viewIndex = 0;
  private extra: number;
  private dist: number;
  private distGoal: number;
  /** Current spring-arm fraction (0..1) of the boom. */
  private arm = 1;
  private pivot: V3 = { x: 0, y: 0, z: 0 };
  private seeded = false;
  private fovNow: number;

  constructor(over: Partial<OtsConfig> = {}) {
    this.cfg = makeOtsConfig(over);
    this.pitch = this.cfg.pitch; this.dist = this.distGoal = this.cfg.distance; this.fovNow = this.cfg.fov; this.extra = this.cfg.extraHeight;
  }

  get fov(): number { return this.fovNow; }
  /** Boom length actually in use (after collision), for tests. */
  get armLength(): number { return this.dist * this.arm; }
  /** Unit XZ forward of the movement frame: the base camera direction, never the free-look one. */
  inputForward(out: { x: number; z: number }): { x: number; z: number } { out.x = -Math.sin(this.yaw); out.z = -Math.cos(this.yaw); return out; }

  /** Mouse / drag motion (px): turns the view, or free-looks around the body while Left Alt is held. */
  lookBy(dx: number, dy: number): boolean {
    const c = this.cfg;
    if (this.free.held) { this.free.look(dx, dy, c.sensitivity, c.sensitivity, 1.2); return true; }
    this.yaw = wrapPi(this.yaw - dx * c.sensitivity);
    this.pitch = Math.max(c.minPitch, Math.min(c.maxPitch, this.pitch + dy * c.sensitivity));
    return true;
  }
  zoomBy(factor: number): boolean { this.distGoal = Math.max(this.cfg.minDistance, Math.min(this.cfg.maxDistance, this.distGoal * factor)); return true; }
  get view(): OtsView { return OTS_VIEWS[this.viewIndex]; }
  /** Close → Medium → Far → Close. The boom, look-down angle and height glide to the new preset. */
  cycleView(): OtsView { return this.setView((this.viewIndex + 1) % OTS_VIEWS.length); }
  setView(i: number): OtsView {
    this.viewIndex = Math.max(0, Math.min(OTS_VIEWS.length - 1, i));
    const v = this.view;
    this.distGoal = v.distance; this.pitch = v.pitch;
    return v;
  }
  switchShoulder(): void { this.shoulder = this.shoulder === 1 ? -1 : 1; }
  setFreeLook(on: boolean): void { this.free.set(on); }
  /** Start (or restart) behind the player looking along `yaw` (entering foot mode, respawn, reconnect). Next update snaps the pivot. */
  enter(yaw: number): void { this.yaw = yaw; this.pitch = this.view.pitch; this.extra = this.view.extraHeight; this.free.reset(); this.seeded = false; this.arm = 1; this.dist = this.distGoal; }

  private tmpDir: V3 = { x: 0, y: 0, z: 0 };

  update(dt: number, player: V3, env: OtsEnv): void {
    const c = this.cfg, pv = this.pivot;
    const py = player.y + c.pivotHeight;
    if (!this.seeded) { pv.x = player.x; pv.y = py; pv.z = player.z; this.seeded = true; this.side = this.shoulder; }
    else { const k = damp(dt, c.followTau); pv.x += (player.x - pv.x) * k; pv.z += (player.z - pv.z) * k; pv.y += (py - pv.y) * damp(dt, 0.12); }
    this.side += (this.shoulder - this.side) * damp(dt, c.shoulderTau);
    this.dist += (this.distGoal - this.dist) * damp(dt, 0.15);
    this.extra += (this.view.extraHeight - this.extra) * damp(dt, 0.2);
    this.free.update(dt, c.returnTau);

    // Looking direction (unit): base yaw/pitch plus the free-look offsets.
    const yaw = this.yaw + this.free.yaw, lp = Math.max(c.minPitch - 0.2, Math.min(c.maxPitch, this.pitch + this.free.pitch));
    const cp = Math.cos(lp), d = this.tmpDir;
    d.x = -Math.sin(yaw) * cp; d.y = -Math.sin(lp); d.z = -Math.cos(yaw) * cp;
    // Right of the look direction (XZ): (cos yaw, -sin yaw) for forward (-sin, -cos).
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    // Free-look orbits around the body: the shoulder offset fades as the view turns away from straight behind (looking back at the front of the player).
    const off = c.shoulderOffset * this.side * (this.free.active ? Math.max(0.25, Math.cos(this.free.yaw)) : 1);
    // Anchor: the pivot nudged toward the shoulder; the boom runs back from it. Spring arm marches along the boom to find the first obstacle.
    const ax = pv.x + rx * off, ay = pv.y + this.extra, az = pv.z + rz * off;
    const full = this.dist;
    let clear = 1;
    for (let i = 1; i <= SAMPLES; i++) {
      const f = i / SAMPLES, x = ax - d.x * full * f, y = ay - d.y * full * f, z = az - d.z * full * f;
      if (y < env.groundY(x, z) + c.radius + 0.1 || env.blocked(x, y, z)) { clear = (i - 1) / SAMPLES; break; }
    }
    const goal = Math.max(Math.min(1, this.view.minBoom / full), clear);   // never closer than ~0.35 m (Close); Medium / Far keep a wide minimum so buildings and trees can't collapse them
    this.arm += (goal - this.arm) * damp(dt, goal < this.arm ? c.collideInTau : c.collideOutTau);
    const len = full * this.arm;
    this.pos.x = ax - d.x * len; this.pos.y = ay - d.y * len; this.pos.z = az - d.z * len;
    // Never under the ground, even with a lagging arm.
    const floor = env.groundY(this.pos.x, this.pos.z) + c.radius;
    if (this.pos.y < floor) this.pos.y = floor;
    // Look far ahead along the direction (parallel to the boom), so the shoulder offset leaves the character at the side of the frame.
    this.look.x = this.pos.x + d.x * 20; this.look.y = this.pos.y + d.y * 20; this.look.z = this.pos.z + d.z * 20;
    this.fovNow += (c.fov - this.fovNow) * damp(dt, 0.25);
  }
}
