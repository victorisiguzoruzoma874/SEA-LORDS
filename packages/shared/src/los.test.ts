import { describe, expect, it } from 'vitest';
import { ISLANDS, blockedAt, islandLayout, pushOutOfStructures, segmentBlocked } from './index.js';

let seed = 99; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;

describe('fast blocked test equals pushOutOfStructures', () => {
  it('agrees on the blocked flag at 120k points: random, and hugging every kind of obstacle, on every island, for several body radii', () => {
    let n = 0, blockedN = 0;
    for (const def of ISLANDS) {
      const lay = islandLayout(def);
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < 4000; i++) pts.push([def.x + (rnd() - 0.5) * def.radius * 2.6, def.z + (rnd() - 0.5) * def.radius * 2.6]);
      for (const t of lay.trees.slice(0, 400)) pts.push([t.x + (rnd() - 0.5) * 3, t.z + (rnd() - 0.5) * 3]);
      for (const k of lay.rocks.slice(0, 400)) pts.push([k.x + (rnd() - 0.5) * (k.r * 2.5 + 2), k.z + (rnd() - 0.5) * (k.r * 2.5 + 2)]);
      for (const s of lay.settlements) for (const b of s.buildings) for (let j = 0; j < 12; j++) pts.push([b.x + (rnd() - 0.5) * (b.w + 4), b.z + (rnd() - 0.5) * (b.d + 4)]);
      for (const s of lay.settlements) for (const f of s.fence?.runs ?? []) for (let j = 0; j < 8; j++) { const t = rnd(); pts.push([f.x1 + (f.x2 - f.x1) * t + (rnd() - 0.5), f.z1 + (f.z2 - f.z1) * t + (rnd() - 0.5)]); }
      for (const poi of lay.pois) for (let j = 0; j < 30; j++) pts.push([poi.x + (rnd() - 0.5) * poi.radius * 2, poi.z + (rnd() - 0.5) * poi.radius * 2]);
      for (const [x, z] of pts) for (const r of [0.05, 0.45, 1.2, 3]) {
        const a = pushOutOfStructures(x, z, r).blocked, b = blockedAt(x, z, r);
        if (a !== b) throw new Error(`mismatch on ${def.id} at ${x.toFixed(2)},${z.toFixed(2)} r=${r}: push ${a} fast ${b}`);
        n++; if (a) blockedN++;
      }
    }
    expect(n).toBeGreaterThan(100000);
    expect(blockedN).toBeGreaterThan(2000);          // the blocked branch was really exercised
  });

  it('segmentBlocked equals the sample-every-0.75m loop it replaces', () => {
    const slow = (ax: number, az: number, bx: number, bz: number): boolean => {
      const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.75));
      for (let i = 1; i < n; i++) { const t = i / n; if (pushOutOfStructures(ax + (bx - ax) * t, az + (bz - az) * t, 0.05).blocked) return true; }
      return false;
    };
    let hits = 0, total = 0;
    for (const def of ISLANDS) for (let i = 0; i < 400; i++) {
      const ax = def.x + (rnd() - 0.5) * def.radius * 1.5, az = def.z + (rnd() - 0.5) * def.radius * 1.5, ang = rnd() * 6.283, len = 2 + rnd() * 60;
      const bx = ax + Math.sin(ang) * len, bz = az + Math.cos(ang) * len;
      const a = slow(ax, az, bx, bz); expect(segmentBlocked(ax, az, bx, bz)).toBe(a); total++; if (a) hits++;
    }
    expect(hits).toBeGreaterThan(100); expect(hits).toBeLessThan(total);
  });
});
