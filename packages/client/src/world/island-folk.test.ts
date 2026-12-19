import { describe, expect, it } from 'vitest';
import { ANIMALS, ISLANDS, groundY, islandLayout, pushOutOfStructures } from '@ahoy/shared';
import { buildIslandFolk, undergrowthPlan, UNDERGROWTH_DENSITY } from './island-folk';
import { WORLD_MODEL_IDS, worldModelNow } from './model-library';
import { landmarkTrees } from './pack-trees';
import { WORLD_ANIMALS } from './animals';

describe('world models', () => {
  it('never loads outside a browser: callers keep their built-in shapes', () => {
    expect(worldModelNow('paladin')).toBeNull();
    expect(buildIslandFolk(ISLANDS[0], 'high')).toBeNull();
  });
  it('draws the big game and every creature from a model', () => {
    for (const id of Object.keys(ANIMALS) as (keyof typeof ANIMALS)[]) if (ANIMALS[id].creature) expect(WORLD_ANIMALS[id], id).toBeTruthy();
    for (const m of Object.values(WORLD_ANIMALS)) expect(WORLD_MODEL_IDS).toContain(m);
  });
});

describe('island scenery plans', () => {
  it('scatters undergrowth on dry, clear ground at the planned density', () => {
    for (const def of ISLANDS) {
      const plan = undergrowthPlan(def);
      expect(plan.length).toBeGreaterThan(Math.PI * def.radius ** 2 * UNDERGROWTH_DENSITY * 0.6);
      for (const s of plan) { expect(s.y).toBeGreaterThanOrEqual(0.6); expect(pushOutOfStructures(s.x, s.z, 0.5).blocked).toBe(false); }
      expect(undergrowthPlan(def)).toEqual(plan);
    }
  });
  it('turns a few big trees of the shared layout into landmarks, clear of the settlements', () => {
    for (const def of ISLANDS) {
      const marks = landmarkTrees(def), lay = islandLayout(def);
      if (def.id === 'rumour_rock') { expect(marks).toEqual([]); continue; }
      expect(marks.length, def.id).toBeGreaterThanOrEqual(2);
      for (const l of marks) {
        expect(lay.trees).toContain(l.tree);
        for (const s of lay.settlements) expect(Math.hypot(s.x - l.tree.x, s.z - l.tree.z)).toBeGreaterThan(s.radius);
      }
      expect(new Set(marks.map(l => l.tree)).size).toBe(marks.length);
    }
  });
});
