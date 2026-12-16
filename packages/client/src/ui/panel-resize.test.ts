import { describe, expect, it } from 'vitest';
import { MIN_SIZE, ZOOM, clampSize, clampZoom, dragZoom, parseSizes } from './panel-resize';

describe('panel resize', () => {
  it('never goes below the minimum or beyond the screen', () => {
    expect(clampSize({ w: 10, h: 10 }, { w: 800, h: 600 })).toEqual({ w: MIN_SIZE.w, h: MIN_SIZE.h });
    expect(clampSize({ w: 5000, h: 5000 }, { w: 800, h: 600 })).toEqual({ w: 784, h: 584 });
  });
  it('still returns the minimum on a tiny viewport', () => { expect(clampSize({ w: 300, h: 300 }, { w: 100, h: 100 })).toEqual({ w: MIN_SIZE.w, h: MIN_SIZE.h }); });
  it('keeps only well-formed saved sizes for known panels', () => {
    const raw = JSON.stringify({ ship: { w: 320, h: 240 }, cargo: { w: 'x', h: 1 }, evil: { w: 1, h: 1 }, crew: { w: 9e9, h: 9e9 } });
    const out = parseSizes(raw, ['ship', 'cargo', 'crew']);
    expect(out.ship).toEqual({ w: 320, h: 240 });
    expect(out.cargo).toBeUndefined();
    expect((out as Record<string, unknown>).evil).toBeUndefined();
    expect(out.crew!.w).toBeLessThanOrEqual(3984);
  });
  it('survives garbage', () => { expect(parseSizes('{nope', ['ship'])).toEqual({}); expect(parseSizes(null, ['ship'])).toEqual({}); expect(parseSizes('7', ['ship'])).toEqual({}); });
  it('zoom stays between the limits and grows right / up, shrinks left / down', () => {
    expect(clampZoom(0.1)).toBe(ZOOM.min); expect(clampZoom(9)).toBe(ZOOM.max); expect(clampZoom(NaN)).toBe(1);
    expect(dragZoom(1, 100, 0)).toBeGreaterThan(1); expect(dragZoom(1, 0, -100)).toBeGreaterThan(1);
    expect(dragZoom(1, -100, 0)).toBeLessThan(1); expect(dragZoom(1, 0, 100)).toBeLessThan(1);
    expect(dragZoom(1, 5000, 0)).toBe(ZOOM.max);
  });
});
