import { describe, expect, it } from 'vitest';
import { crossed, entranceAt, gritTimes } from './boss-entrance-plan';

describe('entranceAt', () => {
  it('starts hidden and still, ends fully risen with the peak spent', () => {
    const s = entranceAt(0), e = entranceAt(1);
    expect(s.rise).toBe(0); expect(s.fade).toBe(0); expect(s.eye).toBe(0); expect(s.charge).toBe(0); expect(s.shake).toBeLessThan(0.1); expect(s.glow).toBe(1);
    expect(e.rise).toBe(1); expect(e.fade).toBe(1); expect(e.eye).toBe(1); expect(e.charge).toBe(0); expect(e.shake).toBeLessThan(0.15);
  });
  it('rise, fade, eyes and charge are monotonic up to the awakening', () => {
    let p = entranceAt(0);
    for (let i = 1; i <= 100; i++) { const e = entranceAt(i / 100 * 0.81); for (const k of ['rise', 'fade', 'eye', 'charge', 'glow'] as const) expect(e[k]).toBeGreaterThanOrEqual(p[k] - 1e-9); p = e; }
  });
  it('is smooth: no frame-to-frame jump bigger than 0.12 in any channel (the charge is released on purpose)', () => {
    let p = entranceAt(0);
    for (let i = 1; i <= 400; i++) { const e = entranceAt(i / 400); for (const k of ['rise', 'fade', 'eye', 'shake', 'glow'] as const) expect(Math.abs(e[k] - p[k])).toBeLessThan(0.12); p = e; }
  });
  it('the shake spikes right after the awakening and decays', () => {
    expect(entranceAt(0.83).shake).toBeGreaterThan(entranceAt(0.7).shake); expect(entranceAt(0.99).shake).toBeLessThan(entranceAt(0.85).shake);
  });
  it('clamps its input and an absurd awaken', () => { expect(entranceAt(-3).rise).toBe(0); expect(entranceAt(9).rise).toBe(1); expect(Number.isFinite(entranceAt(0.5, 5).glow)).toBe(true); });
});
describe('crossed / gritTimes', () => {
  it('crossed fires exactly once over a sweep', () => { let n = 0, p = 0; for (let i = 1; i <= 200; i++) { const u = i / 200; if (crossed(p, u, 0.82)) n++; p = u; } expect(n).toBe(1); });
  it('grit is ascending, before the awakening and denser toward it', () => {
    const g = gritTimes(8, 0.8); expect(g).toHaveLength(8);
    for (let i = 1; i < g.length; i++) expect(g[i]).toBeGreaterThan(g[i - 1]!);
    expect(g[7]!).toBeLessThan(0.8); expect(g[0]!).toBeGreaterThanOrEqual(0.12); expect(g[7]! - g[6]!).toBeLessThan(g[1]! - g[0]!);
    expect(gritTimes(0)).toEqual([]);
  });
});
