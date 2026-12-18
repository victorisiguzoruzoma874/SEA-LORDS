// Builds the Merchant (Mixamo "Ch40": the bearded trader in a long coat): every merchant in the game wears it, the village and harbour traders ashore
// (world/folk.ts) and the crews of merchant ships at sea (world/crew.ts). One web-ready GLB with the skinned body and every clip baked in.
//
//   cd tools/ships && npm install        # once: this script shares that folder's node_modules (see ../models/node_modules link)
//   node tools/models/build-merchant.mjs [sourceDir=<repo root>/new merchant] [outFile=packages/client/public/models/world/characters/merchant.glb]
//
// Inputs (all in `sourceDir`, Mixamo exports of the same 65-bone skeleton):
//   * the SKIN: `Ch40_nonPBR.fbx`: body (skin, coat and one small untextured part on three materials), hair and beard (hair cards with alpha).
//     Each material keeps its own texture (buildRigged multiMaterial); the hair is cut out (MASK, double-sided).
//   * the Locomotion Pack clips: idle, walking, running (walk and run measured for their natural speed, then made on-the-spot cycles), jump,
//     the turns on the spot (90° and the longer turn, both sides) and the strafes (running and walking, both sides).
// The game's base set is Idle / Walk / Run; a clip a model lacks (Attack, LookAround) falls back to Idle (world/folk.ts), so a merchant never fights.
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRigged } from './build-paladin.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, '..', '..');

/** [name, file, loop, t0, t1]: the names the game plays (Idle / Walk / Run), the rest under their own. */
export const MERCHANT_CLIPS = [
  ['Idle', 'idle.fbx', true],
  ['Walk', 'walking.fbx', true],
  ['Run', 'running.fbx', true],
  ['Jump', 'jump.fbx', false],
  ['TurnLeft', 'left turn.fbx', false],
  ['TurnRight', 'right turn.fbx', false],
  ['TurnLeft90', 'left turn 90.fbx', false],
  ['TurnRight90', 'right turn 90.fbx', false],
  ['StrafeLeft', 'left strafe.fbx', true],
  ['StrafeRight', 'right strafe.fbx', true],
  ['StrafeWalkLeft', 'left strafe walking.fbx', true],
  ['StrafeWalkRight', 'right strafe walking.fbx', true],
];

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildRigged({
    src: process.argv[2] ?? join(repo, 'new merchant'),
    out: process.argv[3] ?? join(repo, 'packages/client/public/models/world/characters/merchant.glb'),
    label: 'Merchant', skinFile: 'Ch40_nonPBR.fbx',
    clips: MERCHANT_CLIPS, mannequinClips: [],
    // hair cards and the beard need more triangles than a helmet to keep their shape
    triangles: 11000, texture: 1024,
    multiMaterial: true,
    // bones no clip drives hold the bind pose instead of the last clip's
    restTracks: true,
  });
}
