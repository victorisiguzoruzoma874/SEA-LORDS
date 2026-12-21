import { describe, expect, it } from 'vitest';
import { ISLANDS, islandLayout } from './index.js';
import { clearAhead, steerAround } from './avoid.js';

describe('steerAround', () => {
  it('goes straight at a goal when nothing is in the way', () => {
    const s = steerAround(0, 0, 0, 20, { obstacles: [] });
    expect(s).toMatchObject({ side: 0, boxed: false });
    expect(s.dz).toBeCloseTo(1, 6);
  });
  it('turns aside for a body in the path and never into it', () => {
    const body = { x: 0, z: 4, r: 1 };
    const s = steerAround(0, 0, 0, 20, { obstacles: [body] });
    expect(s.side).not.toBe(0);
    expect(Math.abs(s.dx)).toBeGreaterThan(0.2);
    expect(clearAhead(0, 0, s.dx, s.dz, 4.5, { obstacles: [body] })).toBe(true);
  });
  it('keeps rounding an obstacle the way it chose first', () => {
    const body = { x: 0, z: 4, r: 1 };
    const right = steerAround(0, 0, 0, 20, { obstacles: [body], side: 1 }), left = steerAround(0, 0, 0, 20, { obstacles: [body], side: -1 });
    expect(Math.sign(right.dx)).toBe(-Math.sign(left.dx));
  });
  it('is deterministic', () => {
    const a = steerAround(1, 2, 30, 40, { obstacles: [{ x: 10, z: 14, r: 2 }] }), b = steerAround(1, 2, 30, 40, { obstacles: [{ x: 10, z: 14, r: 2 }] });
    expect(a).toEqual(b);
  });
  it('walks round a real tree trunk', () => {
    const isl = ISLANDS[0]!, t = islandLayout(isl).trees.find((tr) => !islandLayout(isl).trees.some((o) => o !== tr && Math.hypot(o.x - tr.x, o.z - tr.z) < 7))!;
    expect(clearAhead(t.x, t.z - 3, 0, 1, 4.5)).toBe(false);
    const s = steerAround(t.x, t.z - 3, t.x, t.z + 12);
    expect(s.boxed).toBe(false);
    expect(clearAhead(t.x, t.z - 3, s.dx, s.dz, 4.5)).toBe(true);
  });
});
