import { describe, expect, it } from 'vitest';
import { BREATH_EXTRA_MAX, Breather, EXERTION_FALL, FOLLOW_MAX, FollowThrough, Spring, breathExtra, breathHz, exertionTarget, stepExertion } from './secondary-motion';

const run = (f: (t: number) => void, sec: number, dt = 0.001) => { for (let t = 0; t < sec; t += dt) f(t); };

describe('exertion', () => {
  it('rises slowly with effort and drains more slowly, never overshooting', () => {
    expect(exertionTarget(0.5)).toBe(0); expect(exertionTarget(1.5)).toBeLessThan(0.05); expect(exertionTarget(2.4)).toBeCloseTo(0.3);   // a stroll is free, a brisk walk a little, a run everything expect(exertionTarget(6)).toBeCloseTo(1);
    let ex = 0; run(() => { ex = stepExertion(ex, 5, 0.016); }, 2, 0.016); expect(ex).toBeGreaterThan(0.1); expect(ex).toBeLessThan(0.6);
    run(() => { ex = stepExertion(ex, 5, 0.016); }, 30, 0.016); expect(ex).toBeLessThanOrEqual(1); expect(ex).toBeGreaterThan(0.95);
    const peak = ex; run(() => { ex = stepExertion(ex, 0, 0.016); }, 3, 0.016); expect(ex).toBeLessThan(peak); expect(ex).toBeGreaterThan(peak * Math.exp(-EXERTION_FALL * 3 * 1.5));   // still breathing hard 3 s after stopping
  });
  it('is frame-rate independent', () => {
    let a = 0, b = 0; run(() => { a = stepExertion(a, 5, 0.01); }, 4, 0.01); run(() => { b = stepExertion(b, 5, 0.05); }, 4, 0.05); expect(Math.abs(a - b)).toBeLessThan(0.01);
  });
  it('the breath quickens smoothly: phase is continuous and the wave never jumps when the rate changes', () => {
    const br = new Breather(7); let prev = br.step(0.001, 0), maxJump = 0, ex = 0;
    run(() => { ex = Math.min(1, ex + 0.001 / 3); const w = br.step(0.001, ex); maxJump = Math.max(maxJump, Math.abs(w - prev)); prev = w; }, 6);
    expect(maxJump).toBeLessThan(0.02); expect(breathHz(1)).toBeGreaterThan(3 * breathHz(0));
  });
  it('adds nothing at rest (the idle pose breathes on its own) and is bounded when panting', () => {
    expect(breathExtra(0)).toBe(0); expect(breathExtra(1)).toBeCloseTo(BREATH_EXTRA_MAX); expect(breathExtra(0.5)).toBeLessThan(BREATH_EXTRA_MAX);
    expect(new Breather(1).phase).not.toBe(new Breather(2).phase);   // a crowd does not breathe in unison
  });
});

describe('follow-through', () => {
  it('a stop nods the head forward, overshoots a little and settles to zero', () => {
    const ft = new FollowThrough(); let peak = 0, over = 0, sawNeg = false;
    run(t => { ft.step(t < 0.25 ? -6 : 0, 0, 1.5, 0.001); peak = Math.max(peak, ft.headPitch); if (t > 0.3 && ft.headPitch < -0.001) sawNeg = true; over = Math.min(over, ft.headPitch); }, 0.25 + 0.0, 0.001);
    run(() => { ft.step(0, 0, 0, 0.001); peak = Math.max(peak, ft.headPitch); over = Math.min(over, ft.headPitch); }, 3);
    expect(peak).toBeGreaterThan(0.02); expect(peak).toBeLessThanOrEqual(FOLLOW_MAX.headPitch * 1.5); expect(over).toBeLessThan(0);   // under-damped: it swings back past zero
    expect(Math.abs(ft.headPitch)).toBeLessThan(0.002); expect(Math.abs(ft.arm)).toBeLessThan(0.002); void sawNeg;
  });
  it('a start tips the head back and trails the arms; a turn twists the torso against the turn', () => {
    const a = new FollowThrough(); run(() => { a.step(4, 0, 1, 0.001); }, 0.5); expect(a.headPitch).toBeLessThan(0); expect(a.arm).toBeGreaterThan(0); expect(a.handZ).toBeGreaterThan(0);
    const b = new FollowThrough(); run(() => { b.step(0, 3, 1.5, 0.001); }, 0.6); expect(b.chestYaw).toBeLessThan(0); expect(b.headRoll).toBeLessThan(0);
    const c = new FollowThrough(); run(() => { c.step(0, -3, 1.5, 0.001); }, 0.6); expect(c.chestYaw).toBeGreaterThan(0);
  });
  it('is smooth: bounded velocity and acceleration at 1 kHz, even through a hard step input', () => {
    const ft = new FollowThrough(); let prev = 0, pv = 0, maxV = 0, maxA = 0;
    run(t => { ft.step(t < 1 ? 0 : 8, t < 1.5 ? 0 : 4, 2, 0.001); const v = (ft.headPitch - prev) / 0.001, a = (v - pv) / 0.001; if (t > 0.01) { maxV = Math.max(maxV, Math.abs(v)); maxA = Math.max(maxA, Math.abs(a)); } prev = ft.headPitch; pv = v; }, 3);
    expect(maxV).toBeLessThan(1.5); expect(maxA).toBeLessThan(40);
  });
  it('every output stays inside its ceiling for absurd inputs and for huge frame times', () => {
    const ft = new FollowThrough();
    for (let i = 0; i < 400; i++) { ft.step(i % 2 ? 1e4 : -1e4, i % 3 ? 1e3 : -1e3, 99, i % 7 === 0 ? 5 : 0.016); }
    expect(Math.abs(ft.headPitch)).toBeLessThanOrEqual(FOLLOW_MAX.headPitch * 1.5 + 1e-9); expect(Math.abs(ft.chestYaw)).toBeLessThanOrEqual(FOLLOW_MAX.chestYaw * 1.4 + 1e-9);
    expect(Math.abs(ft.arm)).toBeLessThanOrEqual(FOLLOW_MAX.arm * 1.5 + 1e-9); expect(Number.isFinite(ft.handZ)).toBe(true);
  });
  it('the spring is stable and frame-rate independent', () => {
    const a = new Spring(), b = new Spring(); run(() => { a.step(1, 12, 0.4, 0.002); }, 2, 0.002); run(() => { b.step(1, 12, 0.4, 0.04); }, 2, 0.04);
    expect(Math.abs(a.x - 1)).toBeLessThan(0.01); expect(Math.abs(a.x - b.x)).toBeLessThan(0.02);
  });
});
