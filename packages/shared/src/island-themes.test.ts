// The themed islands: Hushwater gets mountains with a trail and a waterfall that hides a cave, Whisper Steps is a desolate
// haunted rock, and every island keeps only a landing (a pier, a merchant stand and a castaway fire).
import { describe, expect, it } from 'vitest';
import {
  FALLS_MOUTH, FALLS_POOL, ISLANDS, caveAt, caveDepth, caveEntrancePadY, caveFloorY, caveRoofY, cavesOf, validateCaves, groundY, hushwaterPeaks, hushwaterTrail, islandById, islandLayout, landAt,
  pushOutOfStructures, waterfallOf,
} from './index.js';

const def = (id: string) => islandById(id)!;

describe('every island', () => {
  it('keeps a landing: pier, merchant stand and a castaway fire, nothing more', () => {
    for (const i of ISLANDS) {
      const l = islandLayout(i);
      expect(l.settlements, i.id).toHaveLength(1);
      const v = l.settlements[0]!;
      expect(v.kind).toBe('landing');
      expect(v.buildings.map(b => b.kind).sort()).toEqual(['campfire', 'dock', 'storehouse']);
      expect(v.merchant).toBeDefined();
      expect(landAt(v.x, v.z)?.id, i.id).toBe(i.id);
      expect(pushOutOfStructures(v.x, v.z, 0.5).blocked, `${i.id} fire is in the open`).toBe(false);
    }
  });
});

describe('Hushwater: mountains, a trail round the mountainside, a waterfall over a cave', () => {
  const d = def('sleepers_isle');
  it('has big mountains, with the plain and the zones of the quests between them', () => {
    const peaks = hushwaterPeaks(d);
    expect(peaks.length).toBeGreaterThanOrEqual(3);
    let top = 0;
    for (let x = -d.radius; x <= d.radius; x += 6) for (let z = -d.radius; z <= d.radius; z += 6) top = Math.max(top, groundY(d.x + x, d.z + z));
    expect(top).toBeGreaterThan(70);
    for (const [dx, dz] of [[-40, 30], [30, 30], [0, -30]] as const) {
      const g = groundY(d.x + dx, d.z + dz);
      expect(g, `zone ${dx},${dz}`).toBeGreaterThan(2); expect(g, `zone ${dx},${dz}`).toBeLessThan(30);
    }
  });

  it('has a walkable trail that climbs the mountain: gentle grade, level underfoot, a path on the layout', () => {
    const t = hushwaterTrail(d, 120);
    expect(t.width).toBeGreaterThanOrEqual(4);
    let rise = 0, maxGrade = 0;
    for (let k = 1; k < t.points.length; k++) {
      const a = t.points[k - 1]!, b = t.points[k]!, len = Math.hypot(b.x - a.x, b.z - a.z);
      const ga = groundY(a.x, a.z), gb = groundY(b.x, b.z);
      maxGrade = Math.max(maxGrade, Math.abs(gb - ga) / len);
      rise += Math.max(0, gb - ga);
      expect(Math.abs(ga - a.y), 'ground matches the trail').toBeLessThan(0.3);
      // across the way (±1.5 m) the ground is nearly level
      const nx = -(b.z - a.z) / len, nz = (b.x - a.x) / len;
      expect(Math.abs(groundY(a.x + nx * 1.5, a.z + nz * 1.5) - ga), 'cross slope').toBeLessThan(0.7);
      expect(Math.abs(groundY(a.x - nx * 1.5, a.z - nz * 1.5) - ga), 'cross slope').toBeLessThan(0.7);
    }
    expect(maxGrade).toBeLessThan(0.17);
    expect(rise).toBeGreaterThan(40);
    expect(t.points.at(-1)!.y - t.points[0]!.y).toBeGreaterThan(35);
    expect(islandLayout(d).paths.some(p => p.points.length >= 60)).toBe(true);
  });

  it('has a waterfall that hides a big cave: a flat porch, a sheer cliff behind it, a pool in front', () => {
    const f = waterfallOf(d);
    const cave = cavesOf(d.id).find(c => c.id === f.cave);
    expect(cave, 'cave behind the waterfall').toBeDefined();
    expect(cave!.template).toBe('cavern');
    expect(cave!.mouth.halfW).toBeCloseTo(FALLS_MOUTH.halfW, 5);
    expect(cave!.mouth.height).toBeGreaterThanOrEqual(10);
    expect(cave!.nodes.filter(n => n.r >= 9).length, 'great halls').toBeGreaterThanOrEqual(2);
    expect(cave!.x).toBeCloseTo(f.x, 5); expect(cave!.z).toBeCloseTo(f.z, 5);
    const s = Math.sin(f.yaw), c = Math.cos(f.yaw);
    const at = (u: number, w: number) => groundY(f.x + u * c + w * s, f.z - u * s + w * c);
    // the porch under the cave mouth is level
    for (const u of [-5, 0, 5]) for (const w of [1, -3, -8, -12]) expect(Math.abs(at(u, w) - f.padY), `porch ${u},${w}`).toBeLessThan(0.45);
    expect(caveEntrancePadY(f.x, f.z - 0)).not.toBeNull();
    // the cliff behind it is sheer and high; the lip is where the water leaves
    expect(at(0, -(FALLS_MOUTH.depth + 14))).toBeGreaterThan(f.padY + 18);
    expect(f.lipY - f.padY).toBeGreaterThan(40);
    // the pool in front is a dip
    expect(at(0, FALLS_POOL.w)).toBeLessThan(f.padY - 0.3);
    // the plain the pool opens onto is reachable on foot: gentle ground out in front
    expect(Math.abs(at(0, 30) - f.padY)).toBeLessThan(4);
    expect(landAt(f.x, f.z)?.id).toBe(d.id);
  });

  it('keeps trees off the rock faces and out of the waterfall basin', () => {
    const f = waterfallOf(d), s = Math.sin(f.yaw), c = Math.cos(f.yaw);
    for (const t of islandLayout(d).trees) {
      const u = (t.x - f.x) * c - (t.z - f.z) * s, w = (t.x - f.x) * s + (t.z - f.z) * c;
      expect(Math.abs(u) < FALLS_MOUTH.halfW + 10 && w > -FALLS_MOUTH.depth - 2 && w < 24, 'tree in the basin').toBe(false);
    }
  });
});

describe('Whisper Steps: desolate and haunted', () => {
  const d = def('rumour_rock');
  it('has no village or camp, only a thin wood of dead trees', () => {
    const l = islandLayout(d);
    expect(l.settlements).toHaveLength(1);
    expect(l.settlements[0]!.kind).toBe('landing');
    expect(l.trees.length).toBeGreaterThan(20);
    expect(l.trees.every(t => t.dead)).toBe(true);
    const lush = islandLayout(def('lone_palm'));
    expect(l.trees.length / (d.radius * d.radius)).toBeLessThan(lush.trees.length / (def('lone_palm').radius ** 2));
    expect(lush.trees.some(t => t.dead)).toBe(false);
  });

  it('hides a deep cave behind the falls with a huge boss arena at the back', () => {
    const cave = cavesOf('sleepers_isle').find(c => c.template === 'cavern')!;
    expect(cave.arena, 'arena').toBeTruthy();
    const a = cave.arena!;
    expect(a.r).toBeGreaterThanOrEqual(30);
    expect(a.z - cave.origin.z, 'depth to the arena centre').toBeGreaterThan(110);
    expect(cave.bounds.z1 - cave.bounds.z0, 'whole cave depth').toBeGreaterThan(140);
    expect(caveAt(a.x, a.z)?.id).toBe(cave.id);
    expect(cave.bounds.z1).toBeLessThan(1160); expect(cave.bounds.x0).toBeGreaterThan(-1160); expect(cave.bounds.x1).toBeLessThan(1160);
    // the arena is open floor with a high vault, and no wildlife or chests crowd it
    expect(caveDepth(cave, a.x, a.z).d).toBeGreaterThan(30);
    expect(caveRoofY(cave, a.x, a.z) - caveFloorY(cave, a.x, a.z)).toBeGreaterThan(14);
    for (const c of cave.creatures) expect(Math.hypot(c.x - a.x, c.z - a.z), c.id).toBeGreaterThan(a.r);
    for (const c of cave.containers) expect(Math.hypot(c.x - a.x, c.z - a.z), c.id).toBeGreaterThan(a.r);
    expect(validateCaves()).toEqual([]);
    // you can walk from where you arrive to the arena's centre, through the open space only
    const C = 1, seen = new Set<number>(), key = (x: number, z: number): number => Math.round(x / C) * 100000 + Math.round(z / C);
    const stack: [number, number][] = [[cave.spawn.x, cave.spawn.z]]; seen.add(key(cave.spawn.x, cave.spawn.z));
    let reached = false;
    while (stack.length && !reached) {
      const [x, z] = stack.pop()!;
      if (Math.hypot(x - a.x, z - a.z) < 3) reached = true;
      for (const [dx, dz] of [[C, 0], [-C, 0], [0, C], [0, -C]] as const) {
        const nx = x + dx, nz = z + dz, k = key(nx, nz);
        if (seen.has(k) || caveDepth(cave, nx, nz).d < 0.9) continue;
        seen.add(k); stack.push([nx, nz]);
      }
    }
    expect(reached, 'arena reachable on foot').toBe(true);
  });
});
