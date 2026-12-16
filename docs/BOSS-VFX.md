# Boss and combat VFX

Shared kit: `client/src/world/boss-fx.ts` (+ `boss-fx-plan.ts`, pure and tested). Pooled additive sprites, no lights, per-quality tiers.
`charge(slot, x, y, z, k, palette)` is immediate mode (call each frame); `bolt(from, to, {dur, delay, arc, palette, onLand})` flies a trailed projectile and bursts on landing;
`impact(x, y, z, palette, power)` is the flash + rings + sparks + glints + scorch. Every palette has a gold-white core (`PALETTES`).

| Boss | Entrance | Ranged skill |
|---|---|---|
| Captain Harrow Gale (`captain-view.ts`, new) | climbs out of the deck in mist, roars | `ghost_broadside`: ghost cannonballs (new server skill) |
| Moonbound Oracle (`empress-view.ts`) | rises, eyes ignite, moonlight gathers | `feather_volley` moon shards launched during the telegraph |
| Gorgath (`gorgath-view.ts`) | bursts from the pool, charges, roars | `acid_spit` trailed acid globs |
| Gorrak (`gorrak-view.ts`, `pit-timeline.ts`) | 7 s eruption, an impact per heave | `boulder_hurl` glowing, trailed boulders |
| Fenrath (`moonfang-view.ts`, `boss-entrance-plan.ts`) | moonlight gathers, awakening burst | `moon_lance` bolt + impact per spike |

Player melee: `impact-plan.ts` / `impact-fx.ts` (hit flash, glints, spark fan, rings, hit-stop and shake), `slash-fx.ts` (afterimage layer, finisher smear).
Not yet checked by eye: no browser could run in the build environment. Tune radii, heights and counts in a real browser.
