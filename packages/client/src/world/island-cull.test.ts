import { describe, expect, it } from 'vitest';
import { ISLAND_HIDE, ISLAND_SHOW, islandRelevant, islandShown } from './islands';
import { forestViewOf, inView, type ViewCone } from './forest';

describe('island show/hide has a dead band', () => {
  it('an island hides past ISLAND_HIDE and returns only inside ISLAND_SHOW', () => {
    expect(islandShown(true, ISLAND_HIDE - 1)).toBe(true);
    expect(islandShown(true, ISLAND_HIDE + 1)).toBe(false);
    expect(islandShown(false, ISLAND_SHOW + 1)).toBe(false);
    expect(islandShown(false, ISLAND_SHOW - 1)).toBe(true);
  });
  it('a ship sailing back and forth across the band never makes it blink: one change per crossing of the far edge', () => {
    let shown = true, flips = 0;
    for (let i = 0; i < 2000; i++) {
      const d = ISLAND_SHOW + 50 + Math.sin(i / 17) * 40;            // wanders between SHOW+10 and SHOW+90: inside the band, never past HIDE
      const next = islandShown(shown, d); if (next !== shown) flips++; shown = next;
    }
    expect(flips).toBe(0);
    shown = true; flips = 0;
    for (let d = ISLAND_HIDE - 200; d < ISLAND_HIDE + 200; d += 1) { const n = islandShown(shown, d); if (n !== shown) flips++; shown = n; }
    for (let d = ISLAND_HIDE + 200; d > ISLAND_SHOW - 200; d -= 1) { const n = islandShown(shown, d); if (n !== shown) flips++; shown = n; }
    expect(flips).toBe(2);                                          // out once, back once
  });
});

describe('which islands get a full update', () => {
  const R = 100;
  it('close to the focus, by the camera, or in the view cone: full rate', () => {
    expect(islandRelevant(R, 300, 2000, false)).toBe(true);
    expect(islandRelevant(R, 2000, 300, false)).toBe(true);
    expect(islandRelevant(R, 2000, 2000, true)).toBe(true);
  });
  it('far away, behind and off to the side: throttled', () => {
    expect(islandRelevant(R, 2000, 2000, false)).toBe(false);
  });
  it('an island straight ahead is relevant, one directly behind is not (real camera cone)', () => {
    const v: ViewCone = { dx: 0, dz: 0, cosHalf: 1 };
    forestViewOf(60, 1.78, 0, 0, 1, v);                              // looking along +z
    expect(islandRelevant(R, 2000, 2000, inView(v, 0, 2000, R * 1.3))).toBe(true);
    expect(islandRelevant(R, 2000, 2000, inView(v, 0, -2000, R * 1.3))).toBe(false);
    expect(islandRelevant(R, 2000, 2000, inView(v, 2000, 0, R * 1.3))).toBe(false);
  });
  it('turning toward an island makes it relevant on the same frame', () => {
    const v: ViewCone = { dx: 0, dz: 0, cosHalf: 1 };
    forestViewOf(60, 1.78, 0, 0, 1, v); expect(inView(v, 2000, 0, R * 1.3)).toBe(false);
    forestViewOf(60, 1.78, 1, 0, 0, v); expect(inView(v, 2000, 0, R * 1.3)).toBe(true);
  });
});
