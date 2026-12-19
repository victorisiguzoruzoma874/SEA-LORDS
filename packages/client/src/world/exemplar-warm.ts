// Shader warm-up for figures that are not in the scene yet. three.js links a program the first time a material is DRAWN, and the link stalls the
// frame (tens to hundreds of ms on Windows / Mac drivers). The incremental warm-up (shader-warmup.ts) only sees what is already in the scene, so the
// first Paladin, pirate, merchant, wolf or blade that came into view linked its programs in the middle of a frame: the ship seemed to freeze and then
// jump ahead. This parks ONE hidden exemplar of every figure kind (with each blade they carry) in the scene once the models have loaded. The warm-up
// compiles it (renderer.compile walks hidden objects too) and the programs stay alive while the exemplar does, so a real figure later reuses them.
// Nothing here is drawn, animated or updated.
import * as THREE from 'three';
import type { Quality } from '../state/store';
import { createCharacter, type Character, type CombatProp } from './characters';
import { createCrewCharacter, createPaladinCharacter, createPirateCharacter } from './characters/model-character';
import { canLoadWorldModels, loadWorldModels } from './model-library';
import { createWolfFigure, loadAmbientWolf } from './ambient-wolf';
import type { FolkFigure } from './folk';

const BLADES: readonly CombatProp[] = ['cutlass', 'dagger', 'pistol', 'harpoon', 'rustySword'];

/** Park hidden exemplars in `scene`; returns a function that removes them. A no-op where models cannot load (tests, server). */
export function installExemplarWarm(scene: THREE.Scene, quality: Quality): () => void {
  const group = new THREE.Group();
  group.name = 'exemplar-warm';
  group.visible = false;
  group.position.set(0, -2000, 0);
  const made: Character[] = [], figs: FolkFigure[] = [];
  let gone = false;
  if (canLoadWorldModels()) void Promise.all([loadWorldModels(['paladin', 'voidpirate', 'merchant', 'bounty_hunter']), loadAmbientWolf()]).then(() => {
    if (gone) return;
    const look = 0x1234567;
    const add = (c: Character, prop?: CombatProp): void => { if (prop) { c.setWeapon(prop); c.setDrawn(true); } group.add(c.root); made.push(c); };
    for (const prop of BLADES) add(createPaladinCharacter({ look, role: 'npc_sailor', owner: 'npc', quality, mocapCombat: true }), prop);
    add(createPirateCharacter({ look, role: 'npc_sailor', owner: 'npc', quality }), 'cutlass');
    add(createCrewCharacter({ look, role: 'merchant', owner: 'merchant', quality }));
    add(createCharacter({ look, role: 'crew', owner: 'npc', quality, own: true, referenceId: 'tide-reaver-boarder', unarmedIdle: true, mocap: true }), 'cutlass');
    const wolf = createWolfFigure(0.5); if (wolf) { group.add(wolf.root); figs.push(wolf); }
    scene.add(group);
  }).catch(() => { /* the figures compile on first use, as before */ });
  return () => { gone = true; group.removeFromParent(); for (const c of made) c.dispose(); for (const f of figs) f.dispose(); made.length = 0; figs.length = 0; };
}
