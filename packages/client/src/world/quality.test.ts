import { describe, expect, it } from 'vitest';

describe('fight mode (boarding fight render profile)', () => {
  it('lowers only the cheap runtime values while on, and restores them when off', async () => {
    const { QualityManager, FIGHT_SCALE } = await import('./quality');
    const q = new QualityManager();
    const normal = { ...q.preset }, calls: string[] = [];
    q.onChange((_p, level) => calls.push(level));
    calls.length = 0;
    const ratioBefore = q.pixelRatio(2);
    q.setFightMode(true);
    expect(q.fightMode).toBe(true);
    expect(q.preset.particles).toBeLessThan(normal.particles);
    expect(q.preset.glowParticles).toBeLessThan(normal.glowParticles);
    expect(q.preset.maxLabels).toBeLessThan(normal.maxLabels);
    expect(q.pixelRatio(2)).toBeCloseTo(ratioBefore * FIGHT_SCALE, 5);   // FIGHT_SCALE = 1: the resolution is untouched
    q.setFightMode(true);                  // no change -> no listener call
    expect(calls).toEqual(['high']);
    q.setFightMode(false);
    expect(q.preset).toEqual(normal);
    expect(q.pixelRatio(2)).toBe(ratioBefore);
    expect(calls).toEqual(['high', 'high']);
  });

  it('does not resize the canvas on a switch while FIGHT_SCALE is 1', async () => {
    const { QualityManager, FIGHT_SCALE } = await import('./quality');
    const q = new QualityManager(); let resizes = 0;
    q.onResolutionChange(() => { resizes++; });
    q.setFightMode(true); q.setFightMode(false);
    expect(resizes).toBe(FIGHT_SCALE === 1 ? 0 : 2);
  });

  it('never changes a structural setting, so no shadow map, ocean grid, island or post stack is touched by a switch', async () => {
    const { QualityManager, structuralOf, structuralDelta } = await import('./quality');
    const q = new QualityManager();
    const before = structuralOf(q.preset, q.quality);
    q.setFightMode(true);
    const during = structuralOf(q.preset, q.quality);
    expect(during).toEqual(before);
    expect(structuralDelta(before, during)).toEqual({ shadow: false, ocean: false, islands: false });
    q.setFightMode(false);
    expect(structuralDelta(during, structuralOf(q.preset, q.quality))).toEqual({ shadow: false, ocean: false, islands: false });
    // The first application, and a genuine level change, still apply everything that depends on them.
    expect(structuralDelta(null, before)).toEqual({ shadow: true, ocean: true, islands: true });
    expect(structuralDelta(before, { ...before, quality: 'low', shadowSize: 0 })).toEqual({ shadow: true, ocean: false, islands: true });
  });

  it('records a transition stall the FPS scaler ignores', async () => {
    const { QualityManager, TRANSITION_WINDOW_SEC } = await import('./quality');
    (globalThis as unknown as { document?: { hidden: boolean } }).document ??= { hidden: false };   // sample() reads document.hidden (node test environment)
    const q = new QualityManager();
    q.setFightMode(true);
    q.sample(0.016); q.sample(1.8);        // 1.8 s hitch: dropped by the scaler's stall filter (> 0.25 s) but kept by the probe
    for (let t = 0; t < TRANSITION_WINDOW_SEC; t += 0.016) q.sample(0.016);
    expect(q.transitions).toHaveLength(1);
    expect(q.transitions[0]!.on).toBe(true);
    expect(q.transitions[0]!.maxFrameMs).toBe(1800);
    q.setFightMode(false);
    for (let t = 0; t < TRANSITION_WINDOW_SEC + 0.1; t += 0.016) q.sample(0.016);
    expect(q.transitions).toHaveLength(2);
    expect(q.transitions[1]).toMatchObject({ on: false, maxFrameMs: 16 });
  });
});
