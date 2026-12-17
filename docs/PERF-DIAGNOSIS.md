# SEA LORDS performance diagnosis (diagnostic only, no production code changed)

Compared: **old** = `main` at c2e9842 (before the boarding-combat branch), **new** = `feat/boarding-combat` at 4f4f23f. A third point, 1b9c1bc (before the extra-wildlife PR), is used for the server only.
Harness, raw JSON and scripts: `scripts/perf-diag/` (untracked, nothing under `packages/` was edited; `git diff` was clean afterwards).

## Read this first: how far the numbers can be trusted

| Tier | What |
|---|---|
| **Confirmed (counts)** | Draw calls, triangles, instances, render-pass split, shader programs, texture/buffer uploads, network bytes. Counted by hooking the WebGL draw/create calls from the page (`scripts/perf-diag/hooks.js`). They do not depend on the GPU or on resolution, and they sum **all passes in a frame** (unlike `renderer.info`, which reports the last pass only). `renderer.info` itself was not used because the game does not expose its renderer and exposing it would change production code. |
| **Confirmed (server)** | Server tick time with no browser running (`srvbench.mts`, 40 s per tree, idle world, no players). |
| **Affected by the test environment** | Everything timed in the browser: fps, frame time, JS time per frame, CPU-profile shares. The environment is a 2-core Codespace, headless Chromium with **SwiftShader software GL**, no `KHR_parallel_shader_compile` (the log says so), dev-mode Vite (unminified), 640x400, and the game server on the same two cores. Frame rate was 0.2-0.35 fps, so each 75 s window holds only 11-25 frames. These timings are **not** hardware GPU performance. |
| **Not measured** | Real GPU time, real FPS, on-foot scenarios 1-9, caves, swimming/underwater, fishing, shark/dolphin interaction, floating loot, island approach/loading, VRAM. |
| **Estimates / code-only** | Everything marked "code" below comes from reading the source (three read-only reviews) and was not timed. |

Scenarios actually run (both trees, same harness): stationary ship at open sea, sailing, sailing with steering, 5 NPC ships at 200-320 m, 10 mixed NPC ships at 160-420 m, ship-to-ship combat with cannon fire, and (new tree only) the boarding fight. Also the ship viewer (one design per class) and the island viewer.

## A. Overall condition

The game is heavy on triangles, not on draw calls, and the recent branch made the triangle count worse. The measured scene is **3.1M triangles per frame on `main` and 3.4-4.2M on the branch**, against the 1.2M ceiling in `docs/GRAPHICS-BUDGET.md` for the High tier (the doc calls these proposed ceilings). Draw calls (490-660) are inside the 700 ceiling. The server is not the problem in an idle world (about 5 ms of a 50 ms tick). I could not measure main-thread JS regression: the per-frame JS medians are within noise of each other (old 37-86 ms, new 37-77 ms, at 11-25 frames per window, under software rendering).

## B. Ten biggest bottlenecks (ranked by my judgement; evidence tier in brackets)

1. **Main-pass triangle volume, 3.1-4.2M per frame** [measured]. 94% of triangles are in the main scene pass. Islands dominate (see F), plus ships.
2. **Cannon model on every gun** [measured]. 3,806 triangles per gun; 3, 5, 10, 14, 21 guns for skiff, cutter, brig, frigate, sovereign. Adds 11.8k / 54k / 82k triangles to a skiff / frigate / sovereign and nothing to draw calls (one instanced mesh per ship). Every NPC and merchant ship carries them. `castShadow = true` and `frustumCulled = false` [code].
3. **Entering and leaving the boarding fight** [count measured, time not]. Fight mode switches quality through `quality.onChange` (`world/index.ts:243-256`): shadow map toggled and reallocated, ocean grid rebuilt, **every island disposed and rebuilt** (`islands.setQuality` → `rebuild()`), post stack switched to direct, all targets resized, shader warmup restarted. Measured: about 105 shader program links inside one 60 s window after the switch (programs 333 → 459 in the earlier run). This is a hitch at the leap and again at victory/defeat. It is my change from the last session.
4. **Shader program count and link stalls** [count measured, stall time env-affected]. 272-345 programs by the time the sea scenes settle on `main`, 276-333 on the branch; 56-60 for one island alone. In the test browser 80-95% of main-thread busy time was blocked in `getProgramParameter` (waiting for links). That stall is largely an artefact of the missing parallel compile here, but the count is real.
5. **No island culling** [code; per-island cost measured in viewer]. Every island is updated and drawn each frame until 2600 m from the focus, while all five sit within about 760 m of the origin (`islands.ts:567`).
6. **Enemy simulation on the server** [measured idle, rest code]. 206 enemies are ticked every tick at any distance. The extra-wildlife PR raised it from 147 to 206 enemies and the idle island step from 3.4 to 4.65 ms (+38%). Engaged enemies run a line-of-sight check that samples every 0.75 m and scans all trees/rocks per sample (`combat.ts:393`, `settlements.ts:744`) [code, not measured].
7. **Animals have no animation LOD and are never frustum-culled** [code]. Per-wolf material clones, one AnimationMixer each; Timber Wolf adds a 1.2 MB asset and per-frame emissive writes.
8. **Wave sampling per ship per frame** [code]. 5 `waveHeight` calls per ship, each 2 `surfaceAt` calls with a 12-term sin/cos loop, so about 120 sin/cos pairs per ship per frame, no cache and no distance gate beyond about 900 m. Not timed.
9. **Snapshot traffic** [measured bytes, CPU code]. About 13 KB/s idle, 28 KB/s with 5 ships, 56 KB/s with 10 ships to one client, JSON, full ship list every snapshot, no deltas. Server builds per-player signatures with `JSON.stringify` each snapshot.
10. **Periodic and per-frame churn** [code]. `scene.traverse` over the whole scene every 0.5 s; per-frame `new Set`/`Vector3`/array allocations (entity sync, boarding layer, enemy views); `ShaderWarmup.seen` is never pruned.

## C. Player and camera

Not run live (scenarios 1-9 need on-foot play). Code review found no large per-frame cost in movement, camera or on-foot collision; the camera floor and ground height are evaluated by several independent callers per frame with no per-frame cache [code, small]. Labels project every visible label every frame (cap 60, 24 in fight mode), writing style strings; no layout reads [code]. The per-snapshot UI render (about 10 Hz) redraws the minimap canvas each time [code].

## D. Ships and sailing

- Per ship (viewer, one procedural design, triangles per frame): skiff 5.7k → 17.4k, frigate 12.8k → 67.0k, sovereign 17.5k → 100.0k. The increase equals guns x 3,806 almost exactly (11.4k, 53.3k, 79.9k expected vs 11.8k, 54.2k, 82.4k measured), so the x2.4 hull scale added almost no triangles. Draw calls per ship: 17/23/25 → 18/23/25.
- Scenario deltas: ten mixed ships +0.80M triangles (+24%); combat +0.65M (+19%); five distant ships +0.38M (+12%). Draw calls unchanged or slightly lower.
- Sun-shadow pass: only 41-46 calls and 176-195k triangles (about 6%), so shadows are not the triangle problem.
- Server: ship-ship `separate()` is O(n^2) and `crewShots` up to O(n^3) per tick [code]. With the 5-ship NPC cap this was not visible: the world step was 0.1 ms in every test.
- Wake emission has no distance gate; per-ship `animate` runs for every ship within 650 m [code].
- Naval combat cost on the client is in the ship triangles above; the combat scenario showed no extra draw-call growth.

## E. Ocean and sea

Ocean mesh is a 150x150 grid with Gerstner waves in the vertex shader; its per-frame JS update is uniforms only [code]. Fish/shark/dolphin simulation is capped (160/16/36) and radius-limited around the focus; it rebuilds an `islands` array and a closure each frame [code]. None of this showed up in the CPU profiles (marine-sim self time was 66-90 ms per 75 s window). GPU cost of the water shader and the 7-target post chain (SMAA, bloom, half-res GTAO) could not be measured here.

## F. World and environment

Island viewer, one island at a time, close camera (not the in-game LOD situation), triangles per frame / draw calls: Saltborn Cay 1.39M / 292, Sleeper's Isle 1.53M / 301, Rumour Rock 2.05M / 446, **Lone Palm 3.01M / 562**. Crescent Bay did not finish. In the open-sea scene the whole world totals about 3.1M, so forest LOD tiers are doing work at distance, but the islands are the largest single contributor [measured pieces, attribution inferred]. About 300k of the extra triangles at baseline on the branch (+0.32M with only the home skiff) are **not attributed**: the skiff's own guns are 11k; most likely cannons on NPC or merchant ships that respawn in range, but I did not isolate it.

Enemies and animals stream within 60 m only; they pop in and out at that edge without hysteresis, each time doing a full skinned clone [code]. Client-side cost of the 206 enemies was not measured.

## G. Recent updates and what the evidence supports

| Change | Evidence | Verdict |
|---|---|---|
| Cannon GLB on every gun (branch) | +11% triangles baseline, +19-24% with ships; per-ship delta matches gun count exactly | **Confirmed cause of a triangle increase** |
| Fight mode transition (branch) | code path confirmed; +105 program links in window; steady state is lean (about -37% triangles, -45% calls in the first run) | **Confirmed hitch source; magnitude not measurable here** |
| Extra wildlife, e905b2d (main) | enemies 147 → 206, idle server island step +38% | **Confirmed server increase (small in absolute terms)**; client cost unmeasured |
| Ships x2.4 (branch) | no triangle change; larger shadow footprint and collision radii | **No measured cost** |
| Timber Wolf, raider/peasant models, boarding layer | code review: bounded cost, allocations only during fights | Not measurable here |
| Server, branch vs `main` | 4.96 vs 4.85 ms mean tick | No difference |
| Main-thread JS per frame, branch vs `main` | medians within noise | **Cannot confirm a regression** |

Not proven to be a cause: draw calls (flat), GC (0-3% of busy time), JS heap (370-450 MB in both trees, flat within each window), network (identical old vs new).

## H. CPU vs GPU

Counts say the GPU load rose (triangles, no shadow or draw-call change). The test machine cannot split CPU from GPU time. Shader linking and the island rebuild are CPU-side stalls at transitions. Server work is CPU-only and small in an idle world. Anything beyond that is an estimate.

## I. Ten recommended fixes (not implemented)

1. **Instance-LOD the cannon model**: a 300-600 triangle gun at range, full model within roughly 80-120 m, and fewer instances for ships beyond that. Targets bottleneck 2; expected to remove most of the +0.3-0.8M triangles. Risk: visible pop on gun swap.
2. **Make fight mode not rebuild the world**: keep the shadow and post configuration, and lower only resolution scale and particle budgets, or build both island sets once and toggle visibility. Removes the two island rebuilds and most of the 105 recompiles. Risk: smaller saving during the fight.
3. **Pre-warm the fight materials** (compile once during the approach/leap using the existing warmup) if some switch must stay.
4. **Cull and throttle islands by distance/visibility** (hide the update and draw for islands beyond a useful radius, tier the foliage). Biggest steady-state triangle lever. Risk: visible pop-in of distant islands.
5. **Cap and LOD the main pass triangle budget** against the 1.2M ceiling: forest tiers, rock/prop LOD, per-island budget on Lone Palm. Risk: visual density.
6. **Gate server enemy ticks by distance to the nearest player** (idle wanderers at a coarse rate). Cheap, safe for gameplay if enemies near players tick fully. Also cache or coarsen the LOS occlusion sampling.
7. **Animal animation LOD and frustum culling** (skip mixer updates when far or off-screen; share material per wolf variant). Risk: animation pops.
8. **Cache wave height per ship per frame** and skip distant ships. Risk: none if the cache is exact for near ships.
9. **Send ship deltas / skip unchanged ships in snapshots; stop re-stringifying per player.** Risk: protocol change.
10. **Remove periodic and per-frame churn**: replace the 0.5 s whole-scene traverse with add/remove hooks, pool the per-frame Sets/vectors/arrays, prune `ShaderWarmup.seen`.

Expected benefits are estimates; none was tested.

## J. Roadmap

- **Phase 1 (high impact, low risk):** fixes 2 and 3 (my fight-mode transition), 1 (cannon LOD), 8, 10.
- **Phase 2:** fixes 4 and 5 (island culling and a triangle budget), then re-measure on real hardware.
- **Phase 3:** fixes 6, 7, 9 (server and network).
- **Before any of it:** repeat these runs on a real GPU machine in a normal Chrome (parallel shader compile on), with `--hardware` in the existing `scripts/gfx-bench.ts`, and add the on-foot, cave, swimming and fishing scenarios that I could not drive here.

## Problems I noticed and did not change

- The cannon batteries are drawn with `frustumCulled = false`, and the shadow distance culler tests the single-gun bounding sphere rather than the battery, so its decision for cannons uses the wrong bounds (`ship-cannons.ts:93`, `shadow-range.ts`).
- `QualityManager.resetMeasure()` after a fight-mode change hides the transition stall from the FPS scaler.
- My earlier claim in the fight-mode work that it "roughly doubled the frame rate" was measured on software rendering and is not a hardware figure; the stall it adds at the transition was not visible in that test.
