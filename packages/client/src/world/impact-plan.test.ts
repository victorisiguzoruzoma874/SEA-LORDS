import { describe, expect, it } from 'vitest';
import { HITSTOP_CAP, gatherK, impactFeel, impactKind, impactStyle, sparkFan } from './impact-plan';
import { ImpactFx } from './impact-fx';

describe('impact-plan', () => {
  it('classifies blows, parry first', () => {
    expect(impactKind({ parried: true, blocked: true })).toBe('parry'); expect(impactKind({ guardBroken: true, blocked: true })).toBe('break');
    expect(impactKind({ blocked: true })).toBe('block'); expect(impactKind({ killed: true, crit: true })).toBe('kill'); expect(impactKind({ crit: true })).toBe('crit'); expect(impactKind({})).toBe('hit');
  });
  it('finishers, heavy targets and higher tiers burn bigger; low quality trims', () => {
    expect(impactStyle('crit', 1, false, 'high').sparks).toBeGreaterThan(impactStyle('hit', 1, false, 'high').sparks);
    expect(impactStyle('hit', 4, true, 'high').flash).toBeGreaterThan(impactStyle('hit', 1, false, 'high').flash);
    const lo = impactStyle('crit', 1, false, 'low'); expect(lo.glint).toBe(false); expect(lo.ring).toBe(false); expect(lo.sparks).toBeLessThan(impactStyle('crit', 1, false, 'high').sparks);
    expect(impactStyle('parry', 1, false, 'low').ring).toBe(true);
    expect(impactStyle('hit', 1, false, 'high').ring).toBe(false); expect(impactStyle('kill', 1, false, 'high').ring).toBe(true);
  });
  it('the spark fan flies along the blow within its spread, deterministically', () => {
    const f = sparkFan(20, 0, 1, 0.5, 4, 3);
    for (const p of f) { expect(p.vz).toBeGreaterThan(0); expect(Math.abs(Math.atan2(p.vx, p.vz))).toBeLessThanOrEqual(0.5 + 1e-9); expect(Math.hypot(p.vx, p.vz)).toBeLessThanOrEqual(4 + 1e-9); }
    expect(sparkFan(5, 1, 0, 0.5, 4, 9)).toEqual(sparkFan(5, 1, 0, 0.5, 4, 9));
  });
  it('hit-stop stays tiny and capped; parries and breaks are louder than plain hits', () => {
    for (const k of ['hit', 'crit', 'kill', 'parry', 'block', 'break'] as const) for (const t of [1, 4]) for (const h of [false, true]) { const f = impactFeel(k, t, h); expect(f.hitStop).toBeLessThanOrEqual(HITSTOP_CAP); expect(f.shake).toBeLessThanOrEqual(0.7); }
    expect(impactFeel('parry', 1, false).shake).toBeGreaterThan(impactFeel('hit', 1, false).shake); expect(impactFeel('block', 1, false).hitStop).toBe(0);
    expect(impactFeel('hit', 4, true).shake).toBeGreaterThan(impactFeel('hit', 1, false).shake);
  });
  it('the gather glow rises over the lead and is off outside it', () => {
    expect(gatherK(0, 1)).toBe(0); expect(gatherK(0.8, 1)).toBeGreaterThan(0); expect(gatherK(0.95, 1)).toBeGreaterThan(gatherK(0.7, 1)); expect(gatherK(1.1, 1)).toBe(0);
  });
});

describe('ImpactFx', () => {
  it('a hit spawns a flash, sparks and (for a kill) a ring, then goes quiet', () => {
    const fx = new ImpactFx('high'); fx.hit(0, 1, 0, 0, 1, 'kill', 2, true); fx.dust(0, 0, 0, 0, 1);
    const l = fx.live(); expect(l.flashes).toBe(1); expect(l.parts).toBeGreaterThan(10); expect(l.rings).toBe(1);
    for (let i = 0; i < 200; i++) fx.update(0.016);
    expect(fx.live()).toEqual({ flashes: 0, parts: 0, rings: 0 }); fx.dispose();
  });
  it('low quality has no dust and survives hammering the pool', () => {
    const fx = new ImpactFx('low'); fx.dust(0, 0, 0, 1, 0); expect(fx.live().parts).toBe(0);
    for (let i = 0; i < 50; i++) fx.hit(i, 1, 0, 1, 0, 'crit', 1, false);
    expect(fx.live().flashes).toBeLessThanOrEqual(3); fx.update(0.016); fx.dispose();
  });
});
