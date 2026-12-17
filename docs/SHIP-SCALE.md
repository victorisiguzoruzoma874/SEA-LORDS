# Ship scale and guns

A 10 m skiff beside a 1.8 m sailor read as a toy, so every hull is `SHIP_SIZE_SCALE` (shared/src/balance.ts, 2.4) times the original GDD length and beam:

| Class | Length x beam (m) |
|---|---|
| Light Skiff | 24 x 8.4 |
| Coastal Cutter | 33.5 x 10.8 |
| Storm Brig | 48 x 14.4 |
| Iron Frigate | 67 x 19.2 |
| Sovereign | 91 x 24 |

Everything else already derived from the class length and beam (hit tests, docking berths, the deck layout and its stations, camera distances, the procedural hull, the model scale), so this one constant moves all of it. Speeds, crews, guns per side and damage are unchanged, so the decks are roomier, not busier.

## Guns

`shared/src/ship-guns.ts` sizes the guns (muzzle-to-breech 1.9 m on the skiff up to 3 m on the flagship) and says where they stand: spread over the middle of the hull (`gunSlotT`, clear of the stern castle and its stairs), breech inboard, muzzle poking `GUN_MUZZLE_OUT` past the rail. The same numbers feed:

- the deck layout (a gun is a row of walking obstacles from its breech to the rail, so crew path round it);
- the procedural fallback gun in `ships.ts`;
- the cannon model (`ship-cannon-plan.ts` mounts, `ship-cannons.ts` instancing, recoil when the ship fires);
- the muzzle flash and smoke (`effects.ts`).

Model hulls (Blender and downloaded designs) are widened or narrowed to the class beam (0.85x to 1.4x) so the guns, the deck and the hull agree.

## Ship looks

Every ship, the player's and the enemy's, is the procedural hull in one of the sixteen designs `classic` (Ivory Voyager) to `ember` (Ember Phoenix) in `shared/src/ship-designs.ts`. The Blender and downloaded model designs were removed. An enemy ship's design is picked from the same sixteen by its id (`npcShipDesign`); its power comes from its class, never its look.
