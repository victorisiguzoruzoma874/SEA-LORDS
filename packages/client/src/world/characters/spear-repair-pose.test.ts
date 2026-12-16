import { describe, expect, it } from 'vitest';
import type { Pose } from './index';
import { POSES, POSE_LOOP, PoseState, type PoseCtx } from './poses';
import { BUILD_DIMS } from './rig';

const run = (pose: Pose, u: number, extra: Partial<PoseCtx> = {}, v: 0 | 1 | 2 = 1): PoseState => {
  const P = new PoseState();
  POSES[pose](P, { d: BUILD_DIMS[v], variant: v, role: 'npc_sailor', T: u * POSE_LOOP[pose], ...extra });
  return P;
};
const nums = (P: PoseState): number[] => [...P.hipsPos.toArray(), ...P.propDir.toArray(), ...P.armR.target.toArray(), ...P.armL.target.toArray(), ...P.legL.target.toArray(), ...P.legR.target.toArray(), P.spine.x, P.head.x];

describe('NPC spear fighting', () => {
  it.each(['guard', 'slash', 'stab', 'lunge'] as Pose[])('%s with a spear is two-handed, finite and holds the spear', (pose) => {
    for (const v of [0, 1, 2] as const) for (let i = 0; i <= 40; i++) {
      const P = run(pose, i / 40, { weapon: 'harpoon', mocapCombat: true }, v);
      expect(nums(P).every(Number.isFinite), `${pose} v${v} u${i}`).toBe(true);
      expect(P.propR).toBe('harpoon');
      expect(P.twoHand).toBe(true);
    }
  });
  it('the thrust drives the hands forward and comes back', () => {
    const rest = run('slash', 0.05, { weapon: 'harpoon' }), hit = run('slash', 0.4, { weapon: 'harpoon' }), end = run('slash', 0.95, { weapon: 'harpoon' });
    expect(hit.armR.target.z).toBeGreaterThan(rest.armR.target.z + 0.2);
    expect(Math.abs(end.armR.target.z - rest.armR.target.z)).toBeLessThan(0.15);
  });
  it('the left hand stays on the shaft ahead of the right', () => {
    for (const u of [0, 0.3, 0.4, 0.7]) { const P = run('slash', u, { weapon: 'harpoon' }); expect(P.armL.target.distanceTo(P.armR.target)).toBeCloseTo(0.34, 5); }
  });
  it('a sword still uses the sword poses', () => {
    expect(run('guard', 0.2, { weapon: 'cutlass' }).propR).toBe('cutlass');
    expect(run('slash', 0.4, { weapon: 'cutlass' }).twoHand).toBeFalsy();
  });
});

describe('squat repair', () => {
  it('crouches low and keeps working across the loop', () => {
    const standing = run('idle', 0).hipsPos.y;
    for (let i = 0; i <= 60; i++) {
      const P = run('repair', i / 60);
      expect(nums(P).every(Number.isFinite), `u${i}`).toBe(true);
      expect(P.hipsPos.y, `u${i}`).toBeLessThan(standing * 0.75);
      expect(P.propR).toBe('hammer');
    }
  });
  it('the hammer arm lifts and strikes', () => {
    const ys = Array.from({ length: 80 }, (_, i) => run('repair', i / 80).armR.target.y);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(0.2);
  });
});
