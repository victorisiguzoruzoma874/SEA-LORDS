import { describe, expect, it } from 'vitest';
import { POSES, POSE_LOOP, PoseState, SAMURAI_CUTS, type PoseCtx } from './poses';
import { BUILD_DIMS, Y } from './rig';

const at = (pose: 'guard' | 'slash', u: number, combo = 0, v: 0 | 1 | 2 = 1) => {
  const P = new PoseState(), c: PoseCtx = { d: BUILD_DIMS[v], variant: v, role: 'crew', T: u * POSE_LOOP[pose], mocap: true, combo };
  POSES[pose](P, c); return P;
};
const snap = (P: PoseState): number[] => [...P.hipsPos.toArray(), P.hips.y, P.spine.x, P.spine.y, ...P.armR.target.toArray(), ...P.armL.target.toArray(), ...P.legR.target.toArray(), ...P.legL.target.toArray(), ...P.propDir.toArray()];
const dist = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));

describe('samurai fight style (players)', () => {
  it('the guard is a low crouch, well below standing height', () => {
    expect(at('guard', 0).hipsPos.y).toBeLessThan(Y.hips - 0.2);
  });
  it.each([0, 1, 2, 3])('cut %i is finite, starts and ends in the guard stance, and chains with no pop', (combo) => {
    for (const v of [0, 1, 2] as const) for (let i = 0; i <= 60; i++) expect(snap(at('slash', i / 60, combo, v)).every(Number.isFinite)).toBe(true);
    const stance = snap(at('guard', 0));
    expect(dist(snap(at('slash', 0, combo)), stance)).toBeLessThan(0.05);
    expect(dist(snap(at('slash', 0.999, combo)), stance)).toBeLessThan(0.15);
  });
  it.each([0, 1, 2, 3])('cut %i reaches its blow at the shared impact phase (hand out in front of the body)', (combo) => {
    expect(at('slash', 0.4, combo).armR.target.z).toBeGreaterThan(0.2);
  });
  it('the leap leaves the ground at the top of the jump and lands again', () => {
    expect(at('slash', 0.3, 1).legR.target.y).toBeGreaterThan(Y.ankle + 0.2);
    expect(at('slash', 0.9, 1).legR.target.y).toBeLessThan(Y.ankle + 0.02);
  });
  it('there are four distinct cuts', () => { expect(SAMURAI_CUTS).toHaveLength(4); });
  it('enemies (no mocap flag) keep their own slash', () => {
    const P = new PoseState(); POSES.slash(P, { d: BUILD_DIMS[1], variant: 1, role: 'crew', T: 0 });
    expect(P.hipsPos.y).toBeGreaterThan(Y.hips - 0.15);
  });
});
