import { describe, expect, it } from 'vitest';
import { ISLANDS, groundY, islandLayout, landAt, landingOf, pushOutOfStructures, settlementAt } from './index.js';

const SOLID = ['storehouse'];

describe('island landings', () => {
  it('give every island a landing and nothing else: the pier, a merchant stand and a castaway fire', () => {
    for (const i of ISLANDS) {
      const l = islandLayout(i);
      const v = l.settlements[0]!;
      expect(l.trees.length).toBeGreaterThan(i.radius * i.radius * 0.007);
      expect(l.paths.length).toBeGreaterThanOrEqual(2);
      expect(v.kind, i.id).toBe('landing');
      expect(l.settlements, i.id).toHaveLength(1);
      expect(v.buildings.map(b => b.kind).sort(), i.id).toEqual(['campfire', 'dock', 'storehouse']);
      expect(v.merchant, i.id).toBeDefined();
    }
  });
  it('are deterministic and have unique names and ids', () => {
    expect(islandLayout(ISLANDS[0]!)).toBe(islandLayout(ISLANDS[0]!));
    const names = ISLANDS.flatMap(i => islandLayout(i).settlements.map(s => s.name));
    expect(new Set(names).size).toBe(names.length);
    const ids = ISLANDS.flatMap(i => islandLayout(i).settlements.flatMap(s => s.buildings.map(b => b.id)));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('put everything on dry land, apart from the pier, and keep the landing clear of trees', () => {
    for (const i of ISLANDS) {
      const l = islandLayout(i);
      for (const s of l.settlements) {
        expect(landAt(s.x, s.z)?.id).toBe(i.id);
        for (const b of s.buildings) if (b.kind !== 'dock') expect(groundY(b.x, b.z), b.id).toBeGreaterThan(0.8);
        expect(landAt(s.merchant.x, s.merchant.z)?.id, `${s.name} merchant`).toBe(i.id);
      }
      for (const t of l.trees) {
        expect(landAt(t.x, t.z)?.id).toBe(i.id);
        const v = l.settlements[0]!;
        expect(Math.hypot(t.x - v.x, t.z - v.z)).toBeGreaterThan(v.radius);
      }
    }
  });
  it('never overlap two solid buildings', () => {
    for (const i of ISLANDS) {
      const all = islandLayout(i).settlements.flatMap(s => s.buildings).filter(b => SOLID.includes(b.kind));
      for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
        const A = all[a]!, B = all[b]!;
        expect(Math.hypot(A.x - B.x, A.z - B.z), `${A.id} vs ${B.id}`).toBeGreaterThan((Math.max(A.w, A.d) + Math.max(B.w, B.d)) * 0.3);
      }
    }
  });
  it('find the landing and settlement at a point', () => {
    const v = landingOf('lone_palm')!;
    expect(settlementAt(v.x, v.z)?.id).toBe(v.id);
    expect(settlementAt(0, 0)).toBeNull();
  });
});

describe('walking among buildings and trees', () => {
  it('pushes a walker out of the merchant stand and a tree trunk, and leaves open ground alone', () => {
    const i = ISLANDS[0]!, l = islandLayout(i);
    const shed = l.settlements[0]!.buildings.find(b => b.kind === 'storehouse')!;
    const p = pushOutOfStructures(shed.x, shed.z, 0.5);
    expect(p.blocked).toBe(true);
    expect(Math.hypot(p.x - shed.x, p.z - shed.z)).toBeGreaterThan(Math.min(shed.w, shed.d) / 2);
    const t = l.trees[0]!;
    const q = pushOutOfStructures(t.x, t.z, 0.5);
    expect(q.blocked).toBe(true);
    expect(Math.hypot(q.x - t.x, q.z - t.z)).toBeGreaterThanOrEqual(t.r + 0.49);
    expect(pushOutOfStructures(0, 0, 0.5)).toEqual({ x: 0, z: 0, blocked: false });
  });
  it('does not block the pier', () => {
    for (const i of ISLANDS) {
      const v = landingOf(i.id)!;
      const dock = v.buildings.find(b => b.kind === 'dock')!;
      expect(pushOutOfStructures(dock.x, dock.z, 0.5).blocked).toBe(false);
    }
  });
});
