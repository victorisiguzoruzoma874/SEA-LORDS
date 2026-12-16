import { describe, expect, it } from 'vitest';
import { allCaves } from '@ahoy/shared';
import { CAVE_MOODS, caveMood, luma } from './cave-mood';

const dist = (a: number, b: number): number => Math.hypot(((a >> 16) & 255) - ((b >> 16) & 255), ((a >> 8) & 255) - ((b >> 8) & 255), (a & 255) - (b & 255));
describe('cave moods', () => {
  const caves = allCaves();
  it('every cave has its own mood and none is dark', () => {
    for (const c of caves) {
      expect(CAVE_MOODS[c.id.slice(c.id.indexOf('.') + 1)], c.id).toBeDefined();
      const m = caveMood(c.id);
      expect(luma(m.ambient)).toBeGreaterThan(0.5); expect(m.ambientIntensity).toBeGreaterThanOrEqual(2.2); expect(m.fogFar).toBeGreaterThanOrEqual(100); expect(m.fogNear).toBeLessThan(m.fogFar);
    }
  });
  it('no two caves look alike: their air differs in colour or in how far you see', () => {
    for (let i = 0; i < caves.length; i++) for (let j = i + 1; j < caves.length; j++) {
      const a = caveMood(caves[i].id), b = caveMood(caves[j].id);
      const d = dist(a.ambient, b.ambient) + dist(a.fog, b.fog) * 0.5 + Math.abs(a.fogFar - b.fogFar) * 0.2 + dist(a.lantern, b.lantern) * 0.2;
      expect(d, `${caves[i].id} vs ${caves[j].id}`).toBeGreaterThan(12);
    }
  });
  it('unknown caves get a stable bright fallback', () => {
    expect(caveMood('x.new_cave')).toEqual(caveMood('x.new_cave')); expect(luma(caveMood('x.new_cave').ambient)).toBeGreaterThan(0.5);
  });
});
