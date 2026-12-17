// Ship model registry: ship designs drawn from a Blender GLB instead of the procedural hull (client ships.ts).
//
// A model is purely cosmetic. The ship's size, hitbox, speed and guns still come from its class (balance.ts
// SHIP_CLASSES); the model is scaled UNIFORMLY so its hull length (Hull node, bowsprit excluded) equals the class
// length, so the hitbox is never changed by the choice of design.
//
// Per-ship numbers below were measured from the files by tools/ships/optimize-ships.mjs (it prints them). Model space:
// bow = +X, up = +Y, waterline = y 0 (model origin: keel below, gunports and deck above). `transform` maps that onto
// the game's convention (bow = +Z, waterline y = 0, hull centred on the origin); nothing is baked into the GLB.
//
// To add a ship: put the .glb in incoming-ships/, add it to SHIPS in tools/ships/optimize-ships.mjs, run the optimiser,
// add a design in ship-designs.ts and an entry here with the numbers it prints.
import type { ShipDesignId } from './ship-designs.js';

export interface ShipModelDef {
  /** Display name (the design's name; kept here so the registry reads on its own). */
  name: string;
  /** Path under the client's public folder. */
  path: string;
  /** Original in incoming-ships/ (never modified). */
  source: string;
  /** Measured in model space (metres before scaling). */
  hullLength: number;
  hullBeam: number;
  /** Main deck top (walkable), above the waterline. */
  deckY: number;
  /** Model space → game space: rotation about Y (radians), offset along the model's keel axis (metres, model space,
   *  added before scaling: centres the hull on the origin) and extra lift above the waterline (game metres). */
  transform: { rotationY: number; keelOffset: number; lift: number;
    /** Extra model-space offset (x, y, z, before rotation and scaling) for files whose origin is not on the keel line at
     *  the waterline (the downloaded ships below). */
    offset?: readonly [number, number, number] };
  /** Base colours by glTF material name. The Blender export left the wood and canvas materials plain white, so the
   *  game colours them here. Materials not listed keep the colour in the file. */
  tints: Partial<Record<'HullWood' | 'DarkWood' | 'MastWood' | 'DeckWood' | 'BandWood' | 'Sail' | 'SailSkull', string>>;
  /** Blend every material's base colour toward `color` by `amount` (0..1): lifts a model that is too dark to read. */
  wash?: { color: string; amount: number };
}

/** No design uses a model any more: every ship is the procedural hull (client ships.ts) in one of the sixteen designs of ship-designs.ts. The registry stays so a model can be added again (see above). */
export const SHIP_MODELS: Partial<Record<ShipDesignId, ShipModelDef>> = {};

export function shipModel(design: ShipDesignId | undefined): ShipModelDef | null {
  return design ? SHIP_MODELS[design] ?? null : null;
}

/** Uniform model scale that makes the model's hull exactly `classLength` long. */
export function shipModelScale(def: ShipModelDef, classLength: number): number {
  return classLength / def.hullLength;
}
