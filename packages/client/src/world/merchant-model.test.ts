// @vitest-environment node
// Every merchant wears the Merchant (tools/models/build-merchant.mjs): the traders ashore, the quest merchants and the hands of merchant ships.
// @ts-ignore: the client is typed for the browser (no Node types); vitest runs this in Node
import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { crewModel } from './characters/model-character';
import { VILLAGER_MODELS, villagerModel } from './folk';
import { WORLD_MODELS } from './model-library';

const glb = new URL('../../public/models/world/characters/merchant.glb', import.meta.url);
function gltfJson(file: URL): { animations: { name: string; extras?: { loop?: boolean; speed?: number } }[]; materials: { name: string; alphaMode?: string; doubleSided?: boolean; pbrMetallicRoughness?: { baseColorTexture?: unknown } }[]; meshes: { name: string }[] } {
  const b = readFileSync(file), len = b.readUInt32LE(12);
  return JSON.parse(b.toString('utf8', 20, 20 + len));
}

describe('the Merchant model', () => {
  it('is registered as a rigged character at the game\'s height', () => {
    expect(WORLD_MODELS.merchant).toMatchObject({ rigged: true, size: 2.1, anchor: 'mixamorigHips' });
  });
  it('every merchant ashore, at sea and in a quest resolves to it', () => {
    for (const id of ['m1', 'trader-7', 'harbour-shop', 'x']) expect(villagerModel(id, 'merchant')).toBe('merchant');
    expect(VILLAGER_MODELS).toContain('merchant');
    for (let look = 0; look < 100; look += 13) {
      expect(crewModel('merchant', 'merchant', look)).toBe('merchant');   // a merchant ship's hand
      expect(crewModel('merchant', 'npc', look)).toBe('merchant');        // a merchant anywhere else
    }
    // other villagers keep their own models
    expect(villagerModel('v1', 'guard')).not.toBe('merchant');
  });
  it('carries the base clips and every Locomotion Pack clip; walk and run keep their natural speed', () => {
    const j = gltfJson(glb), names = j.animations.map((a) => a.name);
    for (const n of ['Idle', 'Walk', 'Run', 'Jump', 'TurnLeft', 'TurnRight', 'TurnLeft90', 'TurnRight90', 'StrafeLeft', 'StrafeRight', 'StrafeWalkLeft', 'StrafeWalkRight']) expect(names).toContain(n);
    const walk = j.animations.find((a) => a.name === 'Walk')!, run = j.animations.find((a) => a.name === 'Run')!;
    expect(walk.extras?.loop).toBe(true); expect(run.extras!.speed!).toBeGreaterThan(walk.extras!.speed!);
  });
  it('keeps each body texture, and the hair and beard are cut-out cards', () => {
    const j = gltfJson(glb);
    const textured = j.materials.filter((m) => m.pbrMetallicRoughness?.baseColorTexture);
    expect(textured.length).toBeGreaterThanOrEqual(3);   // skin, coat, hair
    const hair = j.materials.filter((m) => m.alphaMode === 'MASK');
    expect(hair.length).toBeGreaterThanOrEqual(1); expect(hair.every((m) => m.doubleSided)).toBe(true);
    expect(statSync(glb).size).toBeLessThan(3 * 1024 * 1024);
  });
});
