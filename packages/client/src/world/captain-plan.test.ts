import { describe, expect, it } from 'vitest';
import { AXE_CLIPS } from './characters/axe-captain-data';
import { CAPTAIN_CUTS, ENTRANCE_SEC, ROAR_AT, broadsideOrigin, cutFor, cutTime, entranceAt, sinkAt, zoneFill } from './captain-plan';

describe('captain plan', () => {
  it('every cut names a real clip and stays inside it', () => {
    for (const c of Object.values(CAPTAIN_CUTS)) { const d = AXE_CLIPS[c.clip].duration; expect(c.t0).toBeLessThan(c.hit); expect(c.hit).toBeLessThan(c.t1); expect(c.t1).toBeLessThanOrEqual(d + 1e-6); }
    expect(cutFor('nonsense')).toBe(CAPTAIN_CUTS.cleave);
  });
  it('the blow lands exactly at the strike and the layer fades out afterwards', () => {
    const c = cutFor('slam');
    expect(cutTime(c, 0, 1.4).time).toBeCloseTo(c.t0); expect(cutTime(c, 1.39, 1.4).time).toBeCloseTo(c.hit, 1); expect(cutTime(c, 1.4, 1.4).struck).toBe(true);
    expect(cutTime(c, 1.4 + (c.t1 - c.hit), 1.4).weight).toBeCloseTo(0); expect(cutTime(c, 1.4 + (c.t1 - c.hit), 1.4).time).toBe(c.t1);
  });
  it('the entrance rises smoothly, roars at the end and finishes with the server intro', () => {
    let prev = -1; for (let t = 0; t <= ENTRANCE_SEC; t += 0.05) { const e = entranceAt(t); expect(e.lift).toBeGreaterThanOrEqual(prev - 1e-9); prev = e.lift; }
    expect(entranceAt(0).lift).toBe(0); expect(entranceAt(1.5).lift).toBe(1); expect(entranceAt(0.5).roar).toBe(0); expect(entranceAt(ROAR_AT + 0.1).roar).toBeGreaterThan(0.3);
    expect(entranceAt(ENTRANCE_SEC).done).toBe(true); expect(entranceAt(1.0).done).toBe(false);
  });
  it('sinking, zones and cannon origins behave', () => {
    expect(sinkAt(0)).toBe(0); expect(sinkAt(9)).toBe(1);
    expect(zoneFill(0, 1.5)).toBe(0); expect(zoneFill(1.5, 1.5)).toBeCloseTo(1); expect(zoneFill(0.75, 1.5)).toBeLessThan(0.75);
    const o = broadsideOrigin({ x: 0, z: 0 }, { x: 3, z: 4 }); expect(o[1]).toBe(12); expect(Math.hypot(o[0], o[2])).toBeCloseTo(5 + 14);
  });
});
