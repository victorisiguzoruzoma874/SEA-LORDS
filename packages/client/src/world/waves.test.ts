// @vitest-environment node
import { describe, expect, it } from 'vitest';

describe('waveHeight memo (per-frame cache)', () => {
  it('returns exactly what the uncached sampler returns, reuses an identical query, and never serves a stale value', async () => {
    const w = await import('./waves');
    w.setWaveScale(1); w.setWaveCenter(-1500, -1500);
    const pts: Array<[number, number]> = [[-1300, -1400], [-1500, -1500], [-1688.25, -1411.5], [-1210.125, -1302.75]];
    for (const [x, z] of pts) for (const t of [3, 3.0167, 3.0333, 90.5]) expect(Object.is(w.waveHeight(x, z, t), w.waveHeightUncached(x, z, t))).toBe(true);
    const before = { ...w.waveStats };
    const a = w.waveHeight(-1300, -1400, 12), b = w.waveHeight(-1300, -1400, 12);
    expect(b).toBe(a);
    expect(w.waveStats.hits - before.hits).toBe(1);                       // the second identical query is the only hit
    expect(w.waveStats.calls - before.calls).toBe(2);
    // a different time, centre or weather scale is a different question
    expect(w.waveHeight(-1300, -1400, 12.0167)).toBe(w.waveHeightUncached(-1300, -1400, 12.0167));
    w.setWaveScale(0.4); expect(w.waveHeight(-1300, -1400, 12)).toBe(w.waveHeightUncached(-1300, -1400, 12));
    expect(w.waveHeight(-1300, -1400, 12)).not.toBe(a);
    w.setWaveCenter(-600, -1400); expect(w.waveHeight(-1300, -1400, 12)).toBe(w.waveHeightUncached(-1300, -1400, 12));
    w.setWaveScale(1); w.setWaveCenter(-1500, -1500); expect(w.waveHeight(-1300, -1400, 12)).toBe(a);
  });
  it('survives slot collisions: many distinct points in one frame all keep their own value', async () => {
    const w = await import('./waves');
    w.setWaveScale(1); w.setWaveCenter(-1500, -1500);
    for (let k = 0; k < 2000; k++) { const x = -1700 + (k * 37) % 400 + k * 0.003, z = -1700 + (k * 91) % 400; expect(w.waveHeight(x, z, 5)).toBe(w.waveHeightUncached(x, z, 5)); }
  });
});
