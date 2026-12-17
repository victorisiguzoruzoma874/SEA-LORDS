// How big a ship's guns are (pure; shared by the deck layout, the client's hull builder and the cannon instances so they cannot drift apart).
// One real-looking carriage gun (world/ship-cannons.ts instances the model): barrel length grows with the hull's beam, from a sloop's 1.9 m up to 3 m on a flagship.
// A gun's footprint is `len` long and ~0.52 `len` wide (the model's proportions), centred on its own axis.

/** The muzzle pokes this far past the hull line (m), through the gunport. */
export const GUN_MUZZLE_OUT = 0.35;
/** Model proportions: the carriage is this wide for every metre of length. */
export const GUN_WIDTH_PER_LEN = 0.52;
/** A little more than half the carriage width: the walking obstacle's radius round the gun's axis. */
export const GUN_CLEARANCE = 0.12;

export interface GunDims {
  /** Muzzle-to-breech length (m). */
  len: number;
  /** Obstacle radius of the carriage (m). */
  r: number;
}

/** Gun size for a hull of this beam. */
export function gunDims(beam: number): GunDims {
  const len = Math.min(3, Math.max(1.9, 0.22 * beam + 0.7));
  return { len, r: (len * GUN_WIDTH_PER_LEN) / 2 + GUN_CLEARANCE };
}

/** Where along the hull (t = 0 stern .. 1 bow) broadside gun `i` of `n` stands: spread over the middle of the ship, clear of the stern castle and its stairs. */
export function gunSlotT(i: number, n: number): number { return n === 1 ? 0.45 : 0.3 + (i / (n - 1)) * 0.42; }

/** Where the bow chasers stand along the hull, as a fraction of its length from the middle (ahead of the foremast of every rig). */
export const BOW_GUN_Z = 0.4;

/** |x| of a broadside gun's breech, where the muzzle pokes `GUN_MUZZLE_OUT` past the hull half-width `w`. */
export function gunBreechX(w: number, len: number): number { return w + GUN_MUZZLE_OUT - len; }
