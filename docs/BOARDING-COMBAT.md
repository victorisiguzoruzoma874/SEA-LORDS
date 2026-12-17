# Ship-to-ship boarding combat

Naval combat now ends in a boarding fight instead of a wreck. You wear an enemy ship down with cannons, board it, fight its crew, beat its captain and take the ship. If you fall, your own ship is overrun and the run ends.

```
naval combat -> hull reaches the boarding section -> ships align -> you leap across
  -> 5..10 defenders in waves -> the captain -> captain down -> ship captured
you die at any point -> your guards are overrun -> game over -> lobby
```

## The two-section hull bar

The bar of an NPC ship has two parts (`hullSections` in `shared/src/rules/boardfight.ts`):

| Part | Width | Colour | Meaning |
|---|---|---|---|
| Main | 75 % | green to red | The ship's body. Cannon fire drains this first. |
| Boarding | 25 % (left end) | amber | The last stretch. Reaching it starts the boarding fight. |

Cannon fire can never sink an NPC ship that a player's ship is fighting: `World.applyHit` holds the hull at `maxHull * 0.25` and starts the encounter. If the encounter cannot start (the ship is already locked, or no crew member can board), the ship sinks as before.

## Phases

All of it runs on the server (`server/src/world/boardfight.ts`); clients draw `ShipPublic.boardFight` (public) and `YouState.fight` (yours).

| Phase | What happens | Ends |
|---|---|---|
| `approach` | Both hulls are pinned (`seizeLock`). Your ship glides alongside, rails about 2 m apart. | glide time |
| `leap` | You jump from your rail onto the enemy deck. | 1.4 s |
| `fight` | Defenders come up from the deck hatches in waves of up to 3 (never more than 4 alive). | the last defender dies |
| `boss_intro` | The captain steps out of the stern cabin. Held inert and unhittable. | 3 s |
| `boss` | The captain fights. | he dies |
| `victory` -> `return` | "Captain down". You leap back; the prize is paid out once. | timed |
| `down` | You died on the enemy deck. | 2.2 s |
| `raid` | The surviving defenders leap onto your ship. | 2.8 s |
| `slaughter` | They cut down your guards. | 3.6 s |
| `lost` | Voyage ends as `captured`, your hull is removed, you return to the lobby. | |

## Scaling by ship strength

Strength is the class index: skiff 0, cutter 1, brig 2, frigate 3, sovereign 4.

| Class | Defenders | Defender hp / damage | Captain hp | Raid party |
|---|---|---|---|---|
| Light Skiff | 5 | x1.00 / x1.00 | 520 | 0 |
| Coastal Cutter | 6 | x1.14 / x1.07 | 624 | 1 |
| Storm Brig | 8 | x1.28 / x1.14 | 728 | 2 |
| Iron Frigate | 9 | x1.42 / x1.21 | 832 | 2 |
| Sovereign | 10 | x1.56 / x1.28 | 936 | 3 |

Defender kinds (`boarder` cutlass, `boarder_stabber` dagger, `boarder_brute` hammer) are mixed deterministically: stabbers through the middle, brutes last on the bigger ships. The captain (`ship_captain`) has six attacks: cleave, a two-hit combo, spin, kick, a leaping strike and a backhand.

## Your ship while you are away

Your hired and human crew stay behind as guards (2 to 5). On the cutter and bigger a counter-boarding party crosses to your ship once, as the second wave comes up. That duel is deterministic (`guardsSim`), so the server and every client agree. If your guards lose, the encounter ends as a defeat the same way as dying.

## Safety rules (all tested in `server/src/boardfight.test.ts`)

- One encounter per target ship and per home ship; a second hit during it does nothing.
- The record is removed before any reward or penalty is applied, so a finish can never pay out twice.
- Defenders spawn only in live phases and are all despawned when the encounter leaves them: nothing spawns or attacks after the end.
- The captain is spawned only when every regular defender is dead and every wave is out.
- A lost hull, a disconnected player or a fight longer than 15 minutes calls the encounter off and releases both ships.
- You walk the enemy deck with the same bounds and speed checks as your own deck; a rejected move snaps you back.

## Where things are

| Piece | File |
|---|---|
| Rules, geometry, scaling, guard duel | `shared/src/rules/boardfight.ts` |
| Defender and captain archetypes | `shared/src/combat/enemies.ts` |
| Encounter state machine | `server/src/world/boardfight.ts` |
| Prize payout (shared with the seize) | `payPrize` in `server/src/world/seize.ts` |
| Combat host wiring | `server/src/combat.ts`, `server/src/island-mod.ts` |

## Not in the supplied animation files

There is no death animation among the supplied files, so defeated figures use the procedural `fall` pose.
