import { describe, expect, it } from 'vitest';
import { hushwaterSpawnPlan } from './hushwater-spawns.js';
import { primateSpawnPlan, settlementDistance } from './primate-spawns.js';
import { tigerSpawnPlan } from './tiger-spawns.js';
import { wolfSpawnPlan } from './wolf-spawns.js';
import { wraithSpawnPlan } from './wraith-spawns.js';
import { HUSHWATER_TUNING, PRIMATE_TUNING, TIGER_TUNING, WRAITH_TUNING } from './combat/enemies.js';
import { HUSHWATER_ISLAND_ID } from './hushwater-lair.js';
import { MOONFANG_ISLAND_ID } from './moonfang-lair.js';
import { WHISPER_ISLAND_ID } from './whisper-lair.js';

describe('wildlife: plenty of it, and never next to a village', () => {
  it('every island group places every animal it asks for', () => {
    expect(wraithSpawnPlan().filter(s => s.role === 'roamer')).toHaveLength(WRAITH_TUNING.roamers.count);
    expect(wraithSpawnPlan().filter(s => s.role === 'cave')).toHaveLength(WRAITH_TUNING.cave.count);
    expect(hushwaterSpawnPlan().filter(s => s.role === 'croc')).toHaveLength(HUSHWATER_TUNING.spawns.crocs.count);
    const P = PRIMATE_TUNING.spawns, prim = primateSpawnPlan().filter(s => s.group !== 'mound-guard');
    for (const isl of ['saltborn_cay', 'lone_palm']) {
      expect(prim.filter(s => s.island === isl && s.group === 'chimp-troop')).toHaveLength(P.chimpTroops * P.chimps);
      expect(prim.filter(s => s.island === isl && s.group === 'gorilla-family')).toHaveLength(P.gorillaFamilies * (P.gorillas + P.silverbacks));
    }
  });
  it('Lone Palm (Palmrest) has the most tigers per island size', () => {
    const t = tigerSpawnPlan(), n = (i: string) => t.filter(s => s.island === i).length;
    expect(TIGER_TUNING.extra.lone_palm).toBeGreaterThan(0);
    expect(n('lone_palm')).toBeGreaterThanOrEqual(8);
    expect(n('lone_palm')).toBeGreaterThan(n('crescent_bay'));
  });
  it('no regular enemy stands within 28 m of a village building', () => {
    const MIN = 28;
    for (const s of tigerSpawnPlan()) expect(settlementDistance(s.island, s.x, s.z), s.id).toBeGreaterThanOrEqual(MIN);
    for (const s of primateSpawnPlan().filter(p => p.group !== 'mound-guard')) expect(settlementDistance(s.island, s.x, s.z), s.id).toBeGreaterThanOrEqual(MIN);
    for (const s of hushwaterSpawnPlan().filter(p => p.role === 'croc')) expect(settlementDistance(HUSHWATER_ISLAND_ID, s.x, s.z), s.id).toBeGreaterThanOrEqual(MIN);
    for (const s of wraithSpawnPlan().filter(p => p.role === 'roamer')) expect(settlementDistance(WHISPER_ISLAND_ID, s.x, s.z), s.id).toBeGreaterThanOrEqual(MIN);
    for (const s of wolfSpawnPlan().filter(p => !p.inside)) expect(settlementDistance(MOONFANG_ISLAND_ID, s.x, s.z), s.id).toBeGreaterThanOrEqual(MIN);
  });
});
