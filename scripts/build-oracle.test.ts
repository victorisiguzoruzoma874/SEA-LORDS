// The Moonbound Oracle model (scripts/build-oracle.mjs): the built files are sane game assets with every hang-point the view needs.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EMPRESS_HEIGHT } from '../packages/client/src/world/empress-motion';

const dir = new URL('../packages/client/public/models/boss/', import.meta.url);
const read = (f: string) => {
  const b = readFileSync(new URL(f, dir)), jl = b.readUInt32LE(12);
  return { size: b.length, j: JSON.parse(b.subarray(20, 20 + jl).toString()) as { nodes: { name: string; translation?: number[] }[]; accessors: { count: number; min?: number[]; max?: number[]; type: string }[]; meshes: unknown[]; skins?: unknown[]; animations?: unknown[] } };
};

describe('oracle.glb / oracle-low.glb', () => {
  for (const [file, maxTris, maxBytes] of [['oracle.glb', 40000, 2.5e6], ['oracle-low.glb', 14000, 8e5]] as const) {
    it(`${file}: a light, single-mesh statue at the boss's height with its feet on the floor`, () => {
      const { size, j } = read(file);
      expect(size).toBeLessThan(maxBytes);
      expect(j.meshes).toHaveLength(1); expect(j.skins ?? []).toHaveLength(0); expect(j.animations ?? []).toHaveLength(0);
      const idx = j.accessors.find(a => a.type === 'SCALAR')!; expect(idx.count / 3).toBeLessThan(maxTris); expect(idx.count / 3).toBeGreaterThan(maxTris * 0.7);
      const pos = j.accessors[0]; expect(pos.min![1]).toBeCloseTo(0, 1); expect(pos.max![1]).toBeCloseTo(EMPRESS_HEIGHT, 1);
      expect(Math.abs(pos.min![0]! + pos.max![0]!)).toBeLessThan(1);   // centred on x
    });
    it(`${file}: has the markers the view hangs the eyes, orbs and the staff's landing on`, () => {
      const { j } = read(file), at = (n: string) => j.nodes.find(x => x.name === n)?.translation as number[];
      for (const n of ['eye_L', 'eye_R', 'hand_L', 'hand_R', 'staff_tip', 'crescent']) expect(at(n), n).toHaveLength(3);
      expect(at('eye_L')[0]).toBeLessThan(at('eye_R')[0]); expect(at('eye_L')[1]).toBeGreaterThan(0.8 * EMPRESS_HEIGHT);   // eyes high in the head
      expect(at('staff_tip')[1]).toBeLessThan(0.1); expect(at('staff_tip')[0]).toBeGreaterThan(0.8);   // the staff is in her right hand and reaches the floor
      expect(at('crescent')[1]).toBeGreaterThan(0.85 * EMPRESS_HEIGHT);
    });
  }
});
