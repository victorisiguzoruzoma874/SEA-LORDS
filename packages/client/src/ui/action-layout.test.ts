import { describe, expect, it } from 'vitest';
import { ACTION_OPACITY, ACTION_SIZE, LAND_BUTTONS, clampFrac, defaultSpot, isDefaultActionLayout, sanitizeActionLayout } from './action-layout';

describe('on-land button layout', () => {
  it('keeps only known buttons with finite positions, clamped on screen', () => {
    const l = sanitizeActionLayout({ 'combat-attack': { x: 0.2, y: 0.8 }, jump: { x: 5, y: -3 }, bogus: { x: 0.5, y: 0.5 }, 'combat-guard': { x: 'a', y: 1 }, 'land:run': null });
    expect(Object.keys(l).sort()).toEqual(['combat-attack', 'jump']);
    expect(l.jump).toEqual({ x: clampFrac(5), y: clampFrac(-3) });
    expect(l.jump!.x).toBeLessThan(1); expect(l.jump!.y).toBeGreaterThan(0);
  });
  it('tolerates junk and reports the default', () => {
    expect(sanitizeActionLayout(null)).toEqual({}); expect(sanitizeActionLayout('x')).toEqual({});
    expect(isDefaultActionLayout({})).toBe(true); expect(isDefaultActionLayout({ jump: { x: 0.5, y: 0.5 } })).toBe(false);
  });
  it('offers every on-land button a default spot on screen', () => {
    LAND_BUTTONS.forEach((_, i) => { const p = defaultSpot(i); expect(p.x).toBeGreaterThan(0); expect(p.y).toBeLessThan(1); });
    expect(new Set(LAND_BUTTONS.map((b) => b.id)).size).toBe(LAND_BUTTONS.length);
  });
  it('keeps per-button size and opacity within range and drops the defaults', () => {
    const l = sanitizeActionLayout({ jump: { x: 0.5, y: 0.5, s: 9, o: 0 }, 'combat-guard': { x: 0.5, y: 0.5, s: 1, o: 1 }, 'combat-swap': { x: 0.5, y: 0.5, s: 'big' } });
    expect(l.jump).toEqual({ x: 0.5, y: 0.5, s: ACTION_SIZE.max, o: ACTION_OPACITY.min });
    expect(l['combat-guard']).toEqual({ x: 0.5, y: 0.5 });
    expect(l['combat-swap']).toEqual({ x: 0.5, y: 0.5 });
  });
});
