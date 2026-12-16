# Dual camera system

Two purpose-built rigs, one manager. The existing `DeckCameraRig` (V, on-board view) and the lobby orbit are unchanged.

| Rig | File | Used when |
|---|---|---|
| On-foot over-the-shoulder (OTS) | `world/camera-ots.ts` | `onFoot.state === 'on_foot'` (ashore, piers, wading), external view |
| Sailing chase | `CameraRig` in `world/camera.ts` (framing: `camera-states.ts`) | at sea, aboard or in the water |
| Manager | `world/camera-manager.ts` | every frame: picks the rig, routes free-look, glides switches |
| Settings | `world/camera-config.ts` | `OTS_DEFAULTS`, `SAIL_DEFAULTS`; each rig owns a private copy |

`world/index.ts` calls the manager once per frame from the existing render loop (no second `requestAnimationFrame`). Both rigs write into
the same external camera, so the on-deck blend, cutscenes, shake and post-fx are untouched. No allocations per frame (all vectors are fields).

## On foot (defaults)
Boom 3.4 m (zoom 1.8 – 6.5 m), pivot 1.55 m above the feet, camera 0.8 m toward the right shoulder and 0.28 m above the pivot, 0.14 rad look-down,
FOV 62°, sensitivity 0.0042 rad/px. The camera looks parallel to the boom, so the character sits in the lower left and the centre stays clear.
Sprint still adds its FOV kick. Mouse drag turns the view and the movement frame follows it (the existing movement controller faces the player along it).

**Collision**: a spring arm marches 6 samples along the boom; a sample under the ground or inside a building, tree, rock or fence
(`pushOutOfStructures`, a 2-D footprint test with island bounding boxes first) shortens the arm (τ 0.035 s); it recovers slowly (τ 0.4 s).

## Sailing (defaults)
Framing is per hull: Overview 80° / Close 60° (`CAMERA_STATES`; distance scales with `shipUnit(length)`, so a Sovereign sits ~13 m per unit and the whole ship stays in
frame). Wheel / pinch zoom ×1.6 either way (`SAIL_DEFAULTS.zoomTrim`). Heading follows with the state's damping (0.6 s / 0.3 s): no abrupt turns.
The rig has no ship pitch / roll input, so ocean motion never shakes it. Side offset `horizontalOffset` (0 = centred).
**Collision**: 4 ground samples along the boom (islands) plus the hull boxes of *other* ships within 60 m; the camera is pulled in along the boom.

## Controls (PC)
| Key | Action |
|---|---|
| Mouse drag | turn the view (on foot) / orbit (sailing) |
| Hold **Left Alt** | free-look: 360° and vertical orbit with plain mouse motion, no button; body, heading and steering are untouched; release glides back |
| **X** | switch shoulder (on foot; rebindable as `cam.shoulder`). Draw / sheathe moved to **Z** |
| Wheel | zoom |
| C / touch **VIEW** button | on foot: view cycle **Close** (default) → **Medium** → **Far** (boom 3.4 / 6.5 / 11.5 m, rising pitch and height; `OTS_VIEWS`; Medium / Far keep a minimum boom of 5 / 9 m so villages and forests can't squash them). The same cycle serves PC, phone and iPad: the touch VIEW button reads `VIEW: CLOSE / MEDIUM / FAR`, pinch zoom (14 m max) works on top of it; at sea: sailing view cycle |
| V | on-deck view (as before) |

## Transitions
Landing and boarding glide the pose, FOV and orientation over 0.6 s (`CameraManager.setMode`, smoothstep from the last frame's pose): no cut, no black frame.
Free-look never carries across a switch (reset on mode change, death, respawn and reconnect). Each rig keeps its own settings; the OTS yaw starts from the boom you had in the water.

## Tests
`world/camera-rigs.test.ts`: OTS placement, shoulder switch, free-look orbit / unchanged movement frame / glide back, spring arm shorten + slow restore + query budget,
settings independence, sailing free-look orbit and return, manager switching / glide / reset.
