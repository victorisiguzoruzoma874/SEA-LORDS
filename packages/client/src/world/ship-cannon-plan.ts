// Where each cannon of a ship stands (pure: no three.js, unit-tested). Broadside guns lie across the deck with the breech inboard and the muzzle poking
// GUN_MUZZLE_OUT past the hull line; bow chasers lie along the keel, muzzle forward. The deck layout (shared/deck, deck.ts) keeps the same footprint clear.
import { gunDims, type HullInfo } from '@ahoy/shared';

export interface GunMount {
  /** Body-local centre of the carriage's footprint, standing on the deck. */
  x: number; y: number; z: number;
  /** Rotation about the vertical: the muzzle points along (sin yaw, cos yaw): +PI/2 = out to port (+x), -PI/2 = out to starboard, 0 = bow. */
  yaw: number;
  /** Muzzle-to-breech length (m): the instance's scale. */
  len: number;
  side: 'port' | 'starboard' | 'bow';
}

/** All the mounts of a hull, broadside guns first (port then starboard of each slot), then the bow chasers. */
export function gunMounts(hull: Pick<HullInfo, 'guns' | 'bowGuns' | 'beam'>, deckAt: (z: number) => number): GunMount[] {
  const { len } = gunDims(hull.beam), out: GunMount[] = [];
  for (const g of hull.guns) {
    const y = deckAt(g.z);
    out.push({ x: g.inboard + len / 2, y, z: g.z, yaw: Math.PI / 2, len, side: 'port' });
    out.push({ x: -(g.inboard + len / 2), y, z: g.z, yaw: -Math.PI / 2, len, side: 'starboard' });
  }
  for (const b of hull.bowGuns) out.push({ x: b.x, y: deckAt((b.z0 + b.z1) / 2), z: (b.z0 + b.z1) / 2, yaw: 0, len, side: 'bow' });
  return out;
}
