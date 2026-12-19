# World models (the `incoming-models/` assets in the game)

The source models in `incoming-models/` are turned into web-ready files by `tools/models/optimize-models.mjs`
(into `packages/client/public/models/world/`) and drawn by the client. Everything is optional at run time: in tests, on
the server and when a file fails to load, the game keeps its code-built shapes.

```
cd tools/ships && npm install        # once (tools/models shares this node_modules)
cd ../models && node optimize-models.mjs            # everything; or: characters | animals | ships | trees | nature | <id>
```

Look at the results: `?models=1` (every model on a grid at game size, `&only=wolf&clip=Walk&view=front|side|top`),
`?ships=1&design=pinnace`.

The islands have no villages and no village folk: each island is a landing (pier, the merchant's stand, a campfire) and
wild land. New NPCs are to be added on top of that.

## Where each asset is used

| Asset | Used as | Code |
| --- | --- | --- |
| Paladin (`paladin.glb`) | Every hostile NPC on a ship and the Oathbreaker on Rumour Rock | `world/characters/model-character.ts`, `world/animals.ts` |
| Void Pirate (`voidpirate.glb`) | The NPC sailors of the player's own ship | `world/characters/model-character.ts` |
| Merchant (`merchant.glb`) | Every merchant: at the stand on each island and on merchant ships | `world/settlements.ts`, `world/characters/model-character.ts` |
| Grim bounty hunter (`bounty_hunter.glb`) | The castaways (one camp each on Hushwater, Whisper Steps and Turtle Cove) | `world/castaway-props.ts` |
| Paladin (island humans) | Every human enemy on the islands (scavengers, raiders, stalkers, brutes, sentinels, champions), with the Paladin's fight and movement clips | `world/enemies-view.ts`, `world/combat-anim.ts` |
| Wolf (rigged) | Wildlife with homes, daily rhythm and wildlife-log entries | `shared/fauna.ts`, `world/animals.ts` |
| Banyan, old tree, pine forest | Landmark trees standing where big trees of the shared layout are | `world/pack-trees.ts`, `world/island-folk.ts` |
| Nature pack (1000 assets) | Forest broadleafs, pines and bushes (17 trees × 3 detail tiers) and an undergrowth scatter | `world/pack-trees.ts`, `world/forest.ts`, `world/island-folk.ts` |
| 3 pirate ships | Selectable designs (Blackwater Galleon, Black Corsair, Rover's Pinnace) and the hulls of all NPC ships | `shared/ship-models.ts`, `shared/ship-designs.ts`, `server/world/ship.ts` |

## Adding a model

1. Put the `.glb` in `incoming-models/<group>/` and add its row to `CREDITS.md`.
2. Add a recipe to `MODELS` in the optimiser (`colors: true` for scanned / generated meshes) and run it.
3. Register it in `WORLD_MODELS` (`world/model-library.ts`): path and game size. Check `?models=1&only=<id>`: the model
   must face the yellow arrow (+Z); if not, add its turn to `YAW`.

## Limits and notes

* All models are CC-BY-4.0: `public/models/world/CREDITS.md` ships with the client and must stay.
* The downloaded ships carry their sails in the model: they do not furl or tear, and take no faction tint.
* Landmark trees and undergrowth are client-side scenery; only the landmark's own trunk is solid.
* Ship characters wear their model's own gear: the appearance editor's look, faction outfit colours and held props are
  not shown on a model.
* Static creatures and animals have no skeleton: they sway and bob instead of stepping.
