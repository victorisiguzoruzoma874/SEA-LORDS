import { describe, expect, it } from 'vitest';
import { HELM_WHEEL, POSES, PoseState, type PoseCtx } from './poses';
import { BUILD_DIMS } from './rig';

const run = (helmTurn?: number, T = 1.3): PoseState => {
  const P = new PoseState();
  const c: PoseCtx = { d: BUILD_DIMS[1], variant: 1, role: 'crew', T, helmTurn };
  POSES.helm(P, c);
  return P;
};

describe('helm pose follows the real wheel', () => {
  it('keeps both hands on the rim, rotated with the wheel', () => {
    for (const turn of [-1.1, -0.5, 0, 0.5, 1.1]) {
      const P = run(turn);
      for (const [a] of P.arms) {
        const r = Math.hypot(a.target.x - HELM_WHEEL.center.x, a.target.y - HELM_WHEEL.center.y);
        expect(r).toBeCloseTo(HELM_WHEEL.radius, 5);
        expect(a.ik).toBe(true);
      }
    }
  });
  it('puts the hands on the rim of the ship\'s real wheel, wherever it is and however big', () => {
    const wheel = { x: 0.1, y: 1.3, z: 0.66, r: 0.62 };
    for (const turn of [-0.9, 0, 0.9]) {
      const P = new PoseState();
      POSES.helm(P, { d: BUILD_DIMS[1], variant: 1, role: 'crew', T: 2, helmTurn: turn, helmWheel: wheel });
      for (const [a] of P.arms) expect(Math.hypot(a.target.x - wheel.x, a.target.y - wheel.y)).toBeCloseTo(wheel.r, 5);
    }
  });
  it('a starboard turn moves the hands clockwise as the helmsman sees it, a port turn the other way', () => {
    const rest = run(0), stbd = run(0.8), port = run(-0.8);
    // The hand on the +x side of the wheel (side +1) rises when the wheel turns by +angle (rotation about +Z, which is clockwise seen from behind).
    const hand = (P: PoseState) => P.arms.find(([, s]) => s > 0)![0].target;
    expect(hand(stbd).y).toBeGreaterThan(hand(rest).y);
    expect(hand(port).y).toBeLessThan(hand(rest).y);
  });
  it('is steady while the wheel is held still (no idle steering loop)', () => {
    const a = run(0.4, 0.2), b = run(0.4, 5.7);
    for (const [x, s] of a.arms) expect(b.arms.find(([, t]) => t === s)![0].target.distanceTo(x.target)).toBeLessThan(1e-6);
  });
  it('without a wheel angle it keeps the old idle steering', () => {
    const a = run(undefined, 0.2), b = run(undefined, 3.1);
    expect(a.arms[0][0].target.distanceTo(b.arms[0][0].target)).toBeGreaterThan(0.01);
  });
});
