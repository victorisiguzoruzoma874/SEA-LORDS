// Nothing you cannot see may stop a walker: bushes are walked through, and a trunk straight ahead is gone round.
import { describe, expect, it } from 'vitest';
import { slideStep, pushOutOfStructures, blockedAt, islandLayout, ISLANDS } from './index.js';

const circle = (cx: number, cz: number, r: number) => (x: number, z: number) => {
  const d = Math.hypot(x - cx, z - cz);
  return d >= r ? { x, z } : { x: cx + (x - cx) / d * r, z: cz + (z - cz) / d * r };
};

describe('slideStep', () => {
  it('goes round a trunk met dead ahead instead of standing still', () => {
    const push = circle(0, 1, 0.9);
    let x = 0, z = 0;
    for (let i = 0; i < 40; i++) ({ x, z } = slideStep(x, z, x, z + 0.2, push));
    expect(z).toBeGreaterThan(2);
  });
  it('leaves a free step alone', () => {
    expect(slideStep(0, 0, 0, 0.2, circle(9, 9, 1))).toEqual({ x: 0, z: 0.2 });
  });
});

describe('bushes', () => {
  it('do not block walkers', () => {
    const lay = islandLayout(ISLANDS.find(i => i.id === 'saltborn_cay')!);
    // Bushes with no trunk, rock or building close by.
    const free = lay.trees.filter(t => t.kind === 'bush' && !lay.trees.some(o => o.kind !== 'bush' && Math.hypot(o.x - t.x, o.z - t.z) < 2)
      && !lay.rocks.some(k => Math.hypot(k.x - t.x, k.z - t.z) < k.r + 2));
    expect(free.length).toBeGreaterThan(50);
    for (const b of free.slice(0, 50)) { expect(pushOutOfStructures(b.x, b.z, 0.5).blocked).toBe(false); expect(blockedAt(b.x, b.z, 0.5)).toBe(false); }
  });
});
