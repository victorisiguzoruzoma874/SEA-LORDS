import { describe, expect, it } from 'vitest';

describe('fight mode (boarding fight render profile)', () => {
  it('drops shadows, ocean detail, particles and resolution while on, and restores them when off', async () => {
    const { QualityManager, FIGHT_SCALE } = await import('./quality');
    const q = new QualityManager();
    const normal = { ...q.preset }, calls: string[] = [];
    q.onChange((_p, level) => calls.push(level));
    calls.length = 0;
    const ratioBefore = q.pixelRatio(2);
    q.setFightMode(true);
    expect(q.fightMode).toBe(true);
    expect(q.quality).toBe('low');
    expect(q.preset.shadowSize).toBe(0);
    expect(q.preset.oceanSegments).toBeLessThan(normal.oceanSegments);
    expect(q.preset.particles).toBeLessThan(normal.particles);
    expect(q.pixelRatio(2)).toBeLessThan(ratioBefore);
    expect(q.pixelRatio(2)).toBeLessThanOrEqual(FIGHT_SCALE * 1.0001);
    q.setFightMode(true);                  // no change -> no listener call
    expect(calls).toEqual(['low']);
    q.setFightMode(false);
    expect(q.quality).toBe('high');
    expect(q.preset).toEqual(normal);
    expect(q.pixelRatio(2)).toBe(ratioBefore);
    expect(calls).toEqual(['low', 'high']);
  });
});
