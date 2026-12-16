import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BossFx } from './boss-fx';
import { FX_TIERS, PALETTES, chargeSwell, heatColor, impactPlan, launchDelay, mixHex, moteAt, trailFall, volleyDelays } from './boss-fx-plan';

describe('boss-fx-plan', () => {
  it('heat ramps from the dim edge through the boss colour to the gold-white core', () => {
    const p = PALETTES.acid;
    expect(heatColor(p, 0)).toBe(p.edge); expect(heatColor(p, 0.5)).toBe(p.mid); expect(heatColor(p, 1)).toBe(p.core);
    expect(mixHex(0x000000, 0xffffff, 0.5)).toBe(0x808080);
  });
  it('every palette has a gold-white core (bright red and green channels)', () => {
    for (const p of Object.values(PALETTES)) { expect((p.core >> 16) & 255).toBeGreaterThan(0xf0); expect((p.core >> 8) & 255).toBeGreaterThanOrEqual(0xe0); }
  });
  it('motes spiral inward: they are swallowed at the core and bounded by the radius', () => {
    for (let i = 0; i < 12; i++) for (const t of [0, 0.3, 0.77, 1.9]) { const m = moteAt(i, 12, t, 0.5, 2); expect(Math.hypot(m.x, m.y, m.z)).toBeLessThanOrEqual(2 + 1e-6); expect(m.a).toBeGreaterThanOrEqual(0); expect(m.a).toBeLessThanOrEqual(1); }
    expect(moteAt(3, 12, 0.4, 0.7, 2, 5)).toEqual(moteAt(3, 12, 0.4, 0.7, 2, 5));
  });
  it('the charge core swells with progress and throbs near the end', () => {
    expect(chargeSwell(0.2, 0)).toBeLessThan(chargeSwell(0.6, 0)); expect(chargeSwell(1, 0.01)).not.toBeCloseTo(chargeSwell(1, 0.05), 3);
  });
  it('trail samples fall off in size and alpha and reach back at most 0.28 s', () => {
    let prev = { back: 0, size: 2, alpha: 2 };
    for (let j = 0; j < 9; j++) { const f = trailFall(j, 9); expect(f.back).toBeGreaterThan(prev.back === 0 ? -1 : prev.back - 1); expect(f.size).toBeLessThan(prev.size); expect(f.alpha).toBeLessThan(prev.alpha); expect(f.back).toBeLessThanOrEqual(0.28); prev = f; }
  });
  it('bigger bosses make bigger impacts, capped by the quality tier', () => {
    const hi = FX_TIERS.high, lo = FX_TIERS.low;
    expect(impactPlan(2, hi).sparks).toBeGreaterThan(impactPlan(0.5, hi).sparks); expect(impactPlan(2, hi).flashSize).toBeGreaterThan(impactPlan(0.5, hi).flashSize);
    expect(impactPlan(2.5, lo).sparks).toBeLessThanOrEqual(lo.sparks >> 1); expect(impactPlan(2, lo).glints).toBe(0);
  });
  it('a bolt leaves so that it lands at the strike, volleys fan out', () => {
    expect(launchDelay(1.5, 0.7)).toBeCloseTo(0.8); expect(launchDelay(0.5, 0.7)).toBeCloseTo(0.12);
    const d = volleyDelays(5, 0.4); expect(d[0]).toBe(0); expect(d.every(x => x >= 0 && x <= 0.4 + 1e-9)).toBe(true); expect(d[4]).toBeGreaterThan(d[1]);
  });
});

describe('BossFx', () => {
  const pal = PALETTES.moon;
  it('a bolt flies, lands once, bursts and then everything goes quiet', () => {
    const fx = new BossFx('high'); let landed: number[] | null = null;
    fx.bolt([0, 3, 0], [8, 0, 2], { dur: 0.5, palette: pal, arc: 2, onLand: (x, y, z) => { landed = [x, y, z]; } });
    expect(fx.live().bolts).toBe(1);
    for (let i = 0; i < 20; i++) fx.update(0.016);
    expect(landed).toBeNull();
    for (let i = 0; i < 20; i++) fx.update(0.016);
    expect(landed).toEqual([8, 0, 2]); expect(fx.live().bolts).toBe(0); expect(fx.live().sparks).toBeGreaterThan(0); expect(fx.live().flashes).toBe(1); expect(fx.live().scorches).toBe(1);
    for (let i = 0; i < 400; i++) fx.update(0.016);
    const l = fx.live(); expect(l.sparks + l.flashes + l.rings + l.scorches + l.bolts).toBe(0);
    fx.dispose();
  });
  it('a delayed bolt waits, and the pool recycles when it is full', () => {
    const fx = new BossFx('low');
    fx.bolt([0, 1, 0], [3, 0, 3], { dur: 0.4, delay: 0.3, palette: pal }); for (let i = 0; i < 10; i++) fx.update(0.016);
    expect(fx.live().bolts).toBe(1);
    for (let i = 0; i < 20; i++) fx.bolt([0, 1, 0], [i, 0, 0], { dur: 0.4, palette: pal });
    expect(fx.live().bolts).toBeLessThanOrEqual(FX_TIERS.low.bolts);
    fx.dispose();
  });
  it('charging is immediate mode: it fades out when not fed', () => {
    const fx = new BossFx('medium');
    for (let i = 0; i < 30; i++) { fx.charge(0, 0, 2, 0, i / 30, pal); fx.update(0.016); }
    expect(fx.live().charging).toBe(1);
    for (let i = 0; i < 30; i++) fx.update(0.016);
    expect(fx.live().charging).toBe(0);
    fx.dispose();
  });
  it('noImpact bolts only call back; dispose removes the group', () => {
    const fx = new BossFx('high'), parent = new THREE.Group(); parent.add(fx.group); let n = 0;
    fx.bolt([0, 1, 0], [2, 0, 0], { dur: 0.2, palette: pal, noImpact: true, onLand: () => { n++; } });
    for (let i = 0; i < 30; i++) fx.update(0.016);
    expect(n).toBe(1); expect(fx.live().flashes).toBe(0);
    fx.dispose(); expect(parent.children.length).toBe(0);
  });
});
