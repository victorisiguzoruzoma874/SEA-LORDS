import { describe, expect, it } from 'vitest';
import { ISLANDS, islandLayout, landingOf } from '@ahoy/shared';
import { arrivalText, nextArrival } from './settlements';

describe('settlement arrival', () => {
  it('announces a landing once on entering, stays quiet while inside, and announces again after leaving', () => {
    const v = landingOf('saltborn_cay')!;
    let r = nextArrival(null, v.x, v.z);
    expect(r.announce?.id).toBe(v.id);
    expect(r.id).toBe(v.id);
    r = nextArrival(r.id, v.x + 3, v.z + 2);
    expect(r.announce).toBeNull();
    expect(r.id).toBe(v.id);
    r = nextArrival(r.id, 0, 0);
    expect(r).toEqual({ id: null, announce: null });
    expect(nextArrival(r.id, v.x, v.z).announce?.id).toBe(v.id);
  });
  it('names the landing and the island in the toast', () => {
    const lay = islandLayout(ISLANDS[0]);
    const [landing] = lay.settlements;
    expect(arrivalText(landing)).toContain(landing.name);
    expect(arrivalText(landing)).toMatch(/landing/);
  });
  it('says nothing on open ground', () => {
    expect(nextArrival(null, 0, 0)).toEqual({ id: null, announce: null });
  });
});
