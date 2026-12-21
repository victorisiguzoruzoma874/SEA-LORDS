// Obstacle awareness for anything that walks: look a few metres ahead along a heading and, when something solid is in the way (a trunk, a hut, a tall rock, a cliff face too steep to
// climb, another body), pick the nearest heading that is clear instead of walking into it. Pure and deterministic (the same inputs always give the same heading), so the server's
// return-to-ship walk and the enemies' chase use it, and the client could too. Water is not an obstacle (the ship may lie across it).
import { pushOutOfStructures, HOP_MAX_H } from './settlements.js';
import { limitClimb } from './land.js';

/** A round body in the way (an enemy, a player). */
export interface Obstacle { x: number; z: number; r: number }

export interface AvoidOpts {
  /** The walker's own radius (default 0.5, the on-foot body). */
  radius?: number;
  /** How far ahead to look, in metres (default 4.5). */
  look?: number;
  /** Bodies to go around (never include the walker itself). */
  obstacles?: readonly Obstacle[];
  /** The side taken last time (-1 = left of the goal line, +1 = right): kept while it stays clear, so a wide obstacle is rounded one way, not dithered. */
  side?: -1 | 0 | 1;
  /** Rock height that is cleared without a jump (default HOP_MAX_H). */
  clear?: number;
}

export interface Steer { dx: number; dz: number; /** The side chosen: 0 = straight on. */ side: -1 | 0 | 1; /** True when no heading ahead was clear (the walker is boxed in; `dx/dz` is the goal line). */ boxed: boolean }

const STEP = 1.1;

/** Is the way along the unit heading (hx, hz) clear for `look` metres from (x, z)? */
export function clearAhead(x: number, z: number, hx: number, hz: number, look = 4.5, o: AvoidOpts = {}): boolean {
  const r = o.radius ?? 0.5, clear = o.clear ?? HOP_MAX_H, bodies = o.obstacles ?? [];
  let px = x, pz = z;
  for (let d = STEP; d <= look + 1e-6; d += STEP) {
    const nx = x + hx * d, nz = z + hz * d;
    if (pushOutOfStructures(nx, nz, r, clear).blocked) return false;
    if (limitClimb(px, pz, nx, nz).blocked) return false;      // a face too steep to climb
    for (const b of bodies) { const dx = nx - b.x, dz = nz - b.z, rr = b.r + r; if (dx * dx + dz * dz < rr * rr) return false; }
    px = nx; pz = nz;
  }
  return true;
}

/**
 * The heading to take from (x, z) towards (gx, gz): straight at it when the way ahead is clear, else the nearest clear heading (tried in 20° steps out to 160°, the
 * remembered `side` first). Close to the goal (inside `look`) only the last stretch is checked, so the walker still reaches a target that stands beside an obstacle.
 */
export function steerAround(x: number, z: number, gx: number, gz: number, o: AvoidOpts = {}): Steer {
  const dx = gx - x, dz = gz - z, dist = Math.hypot(dx, dz);
  if (dist < 1e-6) return { dx: 0, dz: 0, side: 0, boxed: false };
  const ux = dx / dist, uz = dz / dist, look = Math.min(o.look ?? 4.5, Math.max(STEP, dist));
  if (clearAhead(x, z, ux, uz, look, o)) return { dx: ux, dz: uz, side: 0, boxed: false };
  const first = o.side === -1 ? -1 : 1, order: number[] = [];
  for (let a = 20; a <= 160; a += 20) order.push(first * a, -first * a);
  for (const deg of order) {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const hx = ux * c - uz * s, hz = ux * s + uz * c;
    if (clearAhead(x, z, hx, hz, look, o)) return { dx: hx, dz: hz, side: deg < 0 ? -1 : 1, boxed: false };
  }
  return { dx: ux, dz: uz, side: o.side ?? 0, boxed: true };
}
