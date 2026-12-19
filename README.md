# SEA LORDS

A 3D multiplayer pirate adventure that runs in the browser. Sail a shared ocean, fight ship to ship, fish, trade,
explore islands and caves on foot, and get your cargo home before you sink.

> **About the name.** The game was developed under the working title **AHOY**. The code, package names
> (`@ahoy/shared`, `@ahoy/server`, `@ahoy/client`), environment variables (`AHOY_*`) and the documents in `docs/`
> still use that name.

**The one rule the whole game is built on:** what you carry is only yours once you bring it home. Every voyage asks
the same question: stay at sea for one more haul, or go home and bank it?

## Contents

- [What the game is](#what-the-game-is)
- [Features](#features)
- [Factions](#factions)
- [Ships](#ships)
- [Story campaign: The Drowned Crown](#story-campaign-the-drowned-crown)
- [Islands, caves and life ashore](#islands-caves-and-life-ashore)
- [Controls](#controls)
- [Getting started](#getting-started)
- [Commands](#commands)
- [Project layout](#project-layout)
- [Architecture](#architecture)
- [Testing](#testing)
- [Deployment](#deployment)
- [3D assets and tools](#3d-assets-and-tools)
- [Documentation](#documentation)
- [Credits and licences](#credits-and-licences)

## What the game is

SEA LORDS is a free-to-play 3D multiplayer pirate game, browser first. Players pick one of four factions, launch a
ship from their faction's harbor and sail a shared 2,400 m square ocean. Gold, materials and cargo collected at sea
sit in the ship's hold and purse, where they can be lost. They are only safe once the captain **extracts** at the
home harbor or a temporary extraction zone.

A voyage goes like this:

1. **Launch** from the lobby with a ship you own, or join an allied ship that has a free crew slot.
2. **Earn** at sea: fish, salvage wrecks, trade with merchants, sink smugglers and enemy ships, loot floating chests.
3. **Survive**: cannon hits open holes, holes let water in, and the crew gets hungry.
4. **Extract**: bring the ship home to bank everything, split evenly among the crew.

If the ship sinks, the crew keeps about 15% and the rest floats away in a chest that any passing ship can take.

## Features

**At sea**

- **Sailing** with sail levels and steering; speed and turn rate depend on ship class, faction, flooding, hull damage and hunger.
- **Crew stations**: helm, cannons, repair, bail and fishing. A solo captain has to switch between them, which is the intended tension of sailing alone.
- **Naval combat**: port and starboard broadsides plus a bow gun. The server simulates every cannonball; each one costs ammo.
- **Flooding and sinking**: hits open holes, water rises, repairers patch and bailers bail. A full hold of water or a hull at zero sinks the ship.
- **Hull repairs**: a quick Patch (materials) or a bigger Overhaul (materials and a repair kit), done while the fight goes on.
- **Hunger**: the crew eats from the food store; a hungry or starving crew sails, reloads and fishes worse.
- **Fishing**: slow the ship, man the fishing station, fill the food store and sell the surplus.
- **Merchants**: invulnerable white-sailed trade ships that move around the ocean, buy cargo at a better rate than the harbor and sell ammo, food, materials and repair kits.
- **Smugglers and wrecks**: NPC smuggler ships that shoot back, and wrecks to salvage, so solo players always have something to do.
- **Boarding and sabotage**: jump overboard, swim to an enemy ship, climb aboard and sabotage it.
- **NPC crew, skills and levels**, and crew, faction and global **chat**.

**Ashore and under water**

- **Islands** with a landing each (a pier to moor at, a merchant's stand and a campfire), forests and beaches.
- **Caves** you can walk into on every island, with treasure and wildlife inside.
- **On-foot combat** with melee weapons on islands, in caves and on the ship's deck, including bosses.
- **Quests and NPCs** with dialogue, journals, containers to search and things to gather and repair.
- **Swimming and diving** with breath and depth, seabed treasure chests, sharks in open water and safe shallows beside the islands.
- **Wildlife**: sea life (reef fish, turtles, jellyfish, manta rays) and island animals, recorded in a Wildlife Log.

**The wider game**

- **Faction wars** that last 21 days. Banked gold and ships sunk add to the faction's score; at the end of a war leftover gold converts to Sea Shards.
- **A 20-stage story campaign** with storyboards, radio hails from the cast and real-time cutscenes.
- **Accounts** (username and password) so progress follows the player between devices.
- **Touch controls** for phones and tablets.

## Factions

Each faction has its own harbor in one corner of the ocean. Ships of other factions take damage inside it.

| Faction | Identity | Strengths | Weaknesses |
|---|---|---|---|
| **Tide Reavers** | Aggressive raiders and boarding specialists | Faster, quicker to turn, faster reload | Weaker hull, shorter cannon range |
| **Ember Fleet** | Heavy naval combat specialists | Stronger hull, more cannon damage, longer range | Slower, slower to turn, slower reload |
| **Saltborn** | Balanced sailors and survival specialists | Best at repair and fishing, slower hunger | Slightly lower cannon damage |
| **Stormcallers** | Mobile raiders and sabotage specialists | Fastest and most agile, fastest reload | Weakest hull, hungrier crew |

## Ships

Ships are crafted in the lobby with banked gold and materials, or unlocked through the story campaign.

| Ship | Role | Crew | Hull | Cargo | Guns per side | Bow guns | Fishers |
|---|---|---|---|---|---|---|---|
| **Light Skiff** | Starter / raider | 1 to 3 | 100 | 20 | 1 | 1 | 1 |
| **Coastal Cutter** | Fast trader | 3 to 5 | 160 | 45 | 2 | 1 | 2 |
| **Storm Brig** | Balanced combat | 5 to 8 | 260 | 70 | 4 | 2 | 3 |
| **Iron Frigate** | Heavy fighter | 8 to 12 | 420 | 110 | 6 | 2 | 4 |
| **Sovereign** | Flagship | 12 to 18 | 650 | 170 | 9 | 3 | 6 |

Bigger ships carry more and hit harder, but they are slower, turn wider and need more hands. Every number above, and
every other tunable value in the game, lives in one file: `packages/shared/src/balance.ts`.

## Story campaign: The Drowned Crown

Forty years ago the **Sovereign Tide**, one great tide that ran in a ring around the whole ocean, broke apart. The
sea has since been split between four fleets, each swearing the others caused the Breaking.

You are **the Captain**, pulled half-drowned from the sea with a brass tide-key you do not remember owning. It is
half of the lock to the **Drowned Crown**, the sunken flagship that once held the ring-tide together.

The campaign has **twenty stages in five acts**, and you earn a bigger ship as you go:

| Act | Stages | Ship |
|---|---|---|
| I. The Skiff | 1 to 4 | Light Skiff |
| II. The Cutter | 5 to 8 | Coastal Cutter |
| III. The Brig | 9 to 12 | Storm Brig |
| IV. The Frigate | 13 to 16 | Iron Frigate |
| V. The Drowned Crown | 17 to 20 | Iron Frigate (the Sovereign is the reward for clearing stage 20) |

Each stage spotlights one character. Stages 1 to 9 introduce the nine supporting characters, stages 10 to 18 bring
each one back for a chapter that reveals a secret, and the last two belong to the Captain.

| Character | Who they are |
|---|---|
| **Old Marrow** | The fisher who pulled you from the sea |
| **Quartermaster Vess** | Runs the harbor; pays when you bank it |
| **Captain Odalys Fenn** | The untouchable merchant |
| **The Gullet** | Tavern gossip; hears everything, believes half |
| **Brannock the Wright** | Shipwright who believes ships have moods |
| **Admiral Ceda Vance** | Ember Fleet; honourable, until she is not |
| **Wren of the Salt** | Saltborn; trades survival lessons for favours |
| **Captain Rook Harrowgate** | Tide Reavers; boarder, braggart, rival |
| **The Stormcaller** | Stormcallers; wants the Crown sunk forever |

How the campaign works:

- Stages unlock one at a time. A stage is cleared by **extracting** after every main objective is done.
- Each stage has **three optional sub-missions**, paid once when the stage is cleared.
- Failing is never permanent: sink and the stage resets, you keep what you banked and lose what you carried.
- Replays pay 25% of the stage gold.
- Campaign progress is permanent and survives faction wars.

The full story is in [docs/STORY.md](docs/STORY.md) (it contains spoilers) and the cutscene storyboard is in
[docs/CUTSCENES.md](docs/CUTSCENES.md).

## Islands, caves and life ashore

Islands rise out of the shared ocean. Ships collide with them, moor at their piers, and the crew can walk ashore.

| Island | Caves |
|---|---|
| **Saltborn Cay** | Tidewatch Hollow (holds the Old Rusty Sword), Smugglers' Grotto |
| **Sleeper's Isle** | Hollow of Echoes, Drowned Vault |
| **Lone Palm** | Coral Hollow |
| **Rumour Rock** | Whisper Cave, Goat Den |
| **Crescent Bay** | Turtle Grotto, Pearl Divers' Cave |

- **Landings** on every island have a merchant's stand by the beach; the castaways keep one camp each.
- **Island merchants and smiths** sell gear that unlocks as you progress, and upgrade weapons.
- **Quests** are pure data run by one engine: adding a quest, an NPC or a dialogue means adding data, not code. See [docs/QUESTS.md](docs/QUESTS.md).
- **Biomes, hazards, gates and bosses** are layered on the islands. See [docs/ISLANDS.md](docs/ISLANDS.md).
- **On-foot combat** works anywhere you are not steering, manning a post or swimming. See [docs/COMBAT-ONFOOT.md](docs/COMBAT-ONFOOT.md).

## Controls

**At sea (desktop)**

| Key | Action |
|---|---|
| W / S | Raise / lower sail |
| A / D | Steer to port / starboard |
| Q / E | Fire port / starboard broadside |
| Space | Fire bow gun |
| Mouse drag / wheel | Orbit / zoom the camera |
| 1 to 5 | Stations: helm, cannons, repair, bail, fishing (boarding actions while aboard an enemy) |
| H / Shift+H | Patch / Overhaul the hull |
| X | Extract (when allowed) |
| T | Trade window (near a merchant) |
| F | Jump overboard / climb aboard |
| R | Return to your ship |
| N | NPC crew |
| K | Skills |
| L | Wildlife Log |
| Enter | Chat |

**On foot (islands and caves)**

| Key | Action |
|---|---|
| W A S D / arrows | Move (Shift sprints) |
| Space | Jump |
| E | Interact / use |
| F | Attack (draws the weapon and swings in one press; hold to keep swinging) |
| Q or right click | Guard (hold) |
| Z | Draw / sheathe weapon |
| `[` / `]` or mouse wheel | Previous / next weapon |
| 1 to 5 | Weapon slots |
| I | Gear |
| X | Switch camera shoulder |
| Left click | Attack, once the weapon is drawn |

On the ship's deck the ship keeps its keys (F use, 1 to 5 stations, X extract), so only Q (guard), Z (draw) and I (gear) fight there. In a boarding fight on an enemy ship the ship's keys are off, so F attacks and 1 to 5 switch weapons.
Every key can be changed in Settings > Controls. On touch devices the on-screen buttons do the same jobs.
Touch controls appear automatically on phones and tablets (or turn them on in Settings). Cutscenes are skipped by holding Esc.

## Getting started

### Requirements

- **Node.js 22**
- **npm**
- **Git LFS**, only if you want the source 3D models (see the note below)
- **Google Chrome**, only for the browser end-to-end test

### Clone

```bash
git clone https://github.com/victorisiguzoruzoma874/SEA-LORDS.git
cd SEA-LORDS
```

> **Git LFS note.** `incoming-models/` holds 34 source 3D models (about 1.6 GB) stored with Git LFS. They are artist
> source files and are **not needed to run the game**: the optimized, web-ready models the game loads are ordinary
> files under `packages/client/public/models/`. To skip the large download, clone with
> `GIT_LFS_SKIP_SMUDGE=1 git clone ...` and fetch the models later with `git lfs pull` if you need them.

### Run

```bash
npm install
npm run dev
```

This starts the game server at `ws://localhost:8787` and the client at `http://localhost:5173`.

Open http://localhost:5173 in two browser windows to play against yourself. To connect to a different server, add
`?server=ws://host:port` to the URL.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Server (tsx watch) and client (Vite) together |
| `npm test` | Unit tests (Vitest) |
| `npm run typecheck` | Type-checks shared, server and client |
| `npm run smoke` | Headless end-to-end test: boots a server and drives bot players through a voyage |
| `npm run scenarios` | Headless gameplay scenarios (boarding, sabotage, NPC crew, sinking, reconnect and more) |
| `npm run e2e` | Two real headless-Chrome players against a real server and client (needs Chrome) |
| `npm run responsive` | Checks the layout at phone, tablet and desktop sizes |
| `npm run loadtest` | N bots for M seconds; prints snapshot timing and bandwidth (`npm run loadtest -- 30 60`) |
| `npm run economy` | Economy simulation; findings are in [docs/BALANCE.md](docs/BALANCE.md) |
| `npm run build` | Production client bundle in `packages/client/dist` |
| `npm start` | Builds the client and serves game and client on one port |

## Project layout

```
packages/
  shared/    Types, wire protocol, balance numbers and pure game rules, used by both server and client
  server/    Authoritative Node + WebSocket simulation: lobby, ships, combat, flooding, hunger,
             merchants, extraction, campaign, quests, islands, accounts, persistence
  client/    Vite + Three.js
    src/world/   3D scene: ocean, ships, islands, caves, characters, animals, camera, input
    src/ui/      Lobby, HUD, trade window, campaign screens, quest journal, chat
    src/net/     WebSocket connection
    src/state/   Client store
    public/      Web-ready models, textures and story art
scripts/     Tests, bots, simulations and model build scripts
tools/       Blender scripts and model optimizers
docs/        Design and reference documents
incoming-models/   Source 3D models (Git LFS), input to tools/models
incoming-ships/    Source ship models, input to tools/ships
```

## Architecture

- **TypeScript everywhere**, as an npm workspaces monorepo with three packages. ES modules throughout.
- **The server is the authority.** It runs a fixed-tick simulation at 20 ticks per second. Clients send only what
  they *intend* to do; the server validates ammo, damage, cargo, gold, trades, crafting, combat hits and
  extraction. A client can never award itself anything.
- **Shared rules are pure functions** in `packages/shared`, used by both sides and covered by unit tests.
- **Content is data.** Ships, factions, prices, quests, NPCs, dialogue, items, loot tables, biomes and bosses are
  data files with validators that run in the tests, so a typo fails CI rather than the game.
- **Networking** is plain WebSockets. Each player receives snapshots of what is within 650 m of their ship or
  swimmer, with coordinates compacted on the wire.
- **Client rendering** is Three.js with plain DOM and TypeScript for the interface (no UI framework).
- **Persistence** is a JSON checkpoint written every 10 seconds, at shutdown and at the end of a war.

| Area | Technology |
|---|---|
| Language | TypeScript |
| 3D rendering | Three.js |
| Client build | Vite |
| Server | Node.js 22, `ws`, run with `tsx` |
| Tests | Vitest, plus headless bot and Chrome scripts |
| Deployment | Docker; Railway-ready |
| CI | GitHub Actions |

## Testing

CI (`.github/workflows/ci.yml`) runs on every push and pull request:

```bash
npm ci
npm run typecheck
npx vitest run
npm run smoke
npm run scenarios
npm run build
```

Run the same commands locally before opening a pull request.

## Deployment

Use Node 22 and `npm ci`, then `npm start`. In production, HTTP and WebSocket traffic share port 8787:
`/health` returns JSON and `/ws` accepts WebSocket connections.

With Docker:

```bash
docker build -t sea-lords .
docker run --init --name sea-lords -p 127.0.0.1:8787:8787 -v sea-lords-data:/app/.data sea-lords
```

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8787` | HTTP and WebSocket listener |
| `AHOY_DATA_DIR` | `.data` in the repository | Where saved state is kept; mount a volume here |
| `AHOY_PERSIST` | enabled | `0` turns off all persistence (for tests) |
| `AHOY_ALLOWED_ORIGINS` | unset | Comma-separated browser origins allowed to connect |
| `AHOY_TRUST_PROXY` | `0` | `1` trusts `X-Forwarded-For`; enable only behind a trusted reverse proxy |
| `AHOY_WAR_SECONDS` | 21 days | War length override for testing |

TLS is terminated by a reverse proxy such as Caddy. Run one server instance per data directory, and back up the data
volume. Passwords are stored only as salted scrypt hashes. The full guide, including the reverse-proxy setup,
connection limits and what is saved across restarts, is in [docs/DEPLOY.md](docs/DEPLOY.md).

## 3D assets and tools

- `incoming-models/` holds 34 source models: characters, animals, buildings, ships, trees and props.
  `tools/models/optimize-models.mjs` turns about 1.6 GB of sources into about 10 MB of web-ready files in
  `packages/client/public/models/world/`. See [docs/WORLD-MODELS.md](docs/WORLD-MODELS.md).
- `incoming-ships/` and `tools/ships/` do the same for ship models.
- `tools/blender/` holds Blender Python scripts that build islands, trees, buildings, animals and cutscene props.
- `scripts/` holds the build scripts for rigged creatures and bosses, and for baking animation clips.

Every model is optional at run time. If a file is missing or fails to load, the game falls back to shapes built in
code, which is also how the tests and the server run without any models.

Preview pages: add `?models=1` to the client URL to see every model on a grid, `?ships=1` for ships, and
`?cast=1` for the story cast.

## Documentation

| Document | What it covers |
|---|---|
| [docs/SPEC.md](docs/SPEC.md) | Build spec for the vertical slice: scope, architecture, rules |
| [docs/STORY.md](docs/STORY.md) | The campaign: cast, twenty stages, sub-missions (spoilers) |
| [docs/CUTSCENES.md](docs/CUTSCENES.md) | Cinematic storyboard |
| [docs/QUESTS.md](docs/QUESTS.md) | Quest engine, NPCs and dialogue |
| [docs/ISLANDS.md](docs/ISLANDS.md) | Items, merchants, biomes, gates, bosses |
| [docs/CAVES.md](docs/CAVES.md) | How island caves work |
| [docs/COMBAT-ONFOOT.md](docs/COMBAT-ONFOOT.md) | On-foot combat |
| [docs/BALANCE.md](docs/BALANCE.md) | Economy simulation findings |
| [docs/TERRAIN.md](docs/TERRAIN.md), [docs/TREES.md](docs/TREES.md) | Island terrain and trees |
| [docs/WORLD-MODELS.md](docs/WORLD-MODELS.md) | Where each 3D model is used |
| [docs/CAMERA-STATES.md](docs/CAMERA-STATES.md) | Camera behaviour |
| [docs/GRAPHICS-BUDGET.md](docs/GRAPHICS-BUDGET.md), [docs/GRAPHICS-UPGRADE.md](docs/GRAPHICS-UPGRADE.md) | Graphics quality and performance budgets |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Running the server in production |

## Credits and licences

Third-party 3D models and motion references are listed in [CREDITS.md](CREDITS.md) and in
`incoming-models/CREDITS.md`, with their authors, sources and licences.

Two things to know before any public release:

- **Some assets have unconfirmed authors or licences.** CREDITS.md marks each of them; they need to be confirmed or
  replaced first.
- **This repository has no licence file yet**, so the code is not licensed for reuse until one is added.
