// The stern castle (the small raised deck the helm stands on) is solid: walkers coming at it from the main deck stop at its walls and get up only
// by the stairs; on top they cannot step off its front edge. For every class and design that draws one (deck/hull.ts hasCastle).
import { describe, expect, it } from 'vitest';
import { SHIP_CLASS_ORDER } from '../types.js';
import { SHIP_DESIGNS, type ShipDesignId } from '../ship-designs.js';
import { hasCastle } from './hull.js';
import { deckLayoutFor, deckPropsFor } from './spots.js';
import { stepWalker, type WalkerPose } from './walk.js';

const DESIGNS = Object.keys(SHIP_DESIGNS) as ShipDesignId[];
const walk = (cls: (typeof SHIP_CLASS_ORDER)[number], design: ShipDesignId, from: WalkerPose, dir: { x: number; z: number }, sec: number) => {
  const layout = deckLayoutFor(cls, design), extra = deckPropsFor(cls, design).walkObstacles;
  let p = from, last = stepWalker(layout, p, { x: 0, z: 0 }, 0, extra);
  const path = [last];
  for (let t = 0; t < sec; t += 1 / 60) { last = stepWalker(layout, p, dir, 1 / 60, extra); p = { x: last.x, z: last.z, yaw: last.yaw }; path.push(last); }
  return path;
};

describe('the stern castle is solid', () => {
  it('the Light Skiff gets one with a castle design, as it is drawn', () => {
    expect(hasCastle('light_skiff', 'classic')).toBe(true);
    expect(deckLayoutFor('light_skiff', 'classic').castle).not.toBeNull();
    expect(deckLayoutFor('light_skiff', 'corsair').castle).toBeNull();
  });

  it('from the main deck, nobody walks into it: only up its stairs', () => {
    for (const cls of SHIP_CLASS_ORDER) for (const design of DESIGNS) {
      const layout = deckLayoutFor(cls, design), c = layout.castle;
      if (!c) continue;
      for (let x = -c.halfW; x <= c.halfW; x += 0.4) for (const ang of [-1.2, -0.6, 0, 0.6, 1.2]) {
        const path = walk(cls, design, { x, z: c.z1 + 2, yaw: Math.PI }, { x: Math.sin(ang), z: -Math.cos(ang) }, 6);
        for (const s of path) {
          const inside = s.z < c.z1 - 0.05 && Math.abs(s.x) < c.halfW;
          // Inside the castle's footprint you are on its top (or the top of a flight), never at main-deck height inside its walls.
          if (inside) expect(s.y, `${cls}/${design} from x ${x.toFixed(1)} heading ${ang}`).toBeGreaterThan(c.top - 0.35);
        }
      }
    }
  });

  it('the stairs take you to the top', () => {
    for (const cls of SHIP_CLASS_ORDER) {
      const layout = deckLayoutFor(cls, 'classic'), c = layout.castle!, st = layout.stairs[0];
      const path = walk(cls, 'classic', { x: st.x, z: st.footZ + 0.5, yaw: Math.PI }, { x: 0, z: -1 }, 6);
      const end = path[path.length - 1];
      expect(end.z, cls).toBeLessThan(c.z1 - 0.5); expect(end.y, cls).toBeCloseTo(c.top, 2);
    }
  });

  it('the helm stands on top of it, where the wheel is drawn', () => {
    for (const cls of SHIP_CLASS_ORDER) {
      const layout = deckLayoutFor(cls, 'classic'), c = layout.castle!;
      for (const h of layout.helm) { expect(h.z, cls).toBeLessThan(c.z1); expect(h.y, cls).toBeCloseTo(c.top, 3); }
    }
  });
});
