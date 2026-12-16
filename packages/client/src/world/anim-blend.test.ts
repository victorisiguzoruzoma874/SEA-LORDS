import { describe, expect, it } from 'vitest';
import { Damped, GaitFilter, anticipation, animDue, animStride, fadeFor, followThrough, phaseMatchedTime, staggerLean } from './anim-blend';

describe('cross-fades', () => {
  it('are quick into a blow, softer out of it, and between walk and run', () => {
    expect(fadeFor('Idle', 'Attack')).toBeLessThan(fadeFor('Attack', 'Idle'));
    expect(fadeFor('Walk', 'Run')).toBeLessThan(fadeFor('Idle', 'Walk'));
    expect(fadeFor(null, 'Idle')).toBe(0.25);
    for (const a of ['Idle', 'Walk', 'Run', 'Attack', 'LookAround', 'WalkLook', null]) for (const b of ['Idle', 'Walk', 'Run', 'Attack', 'LookAround', 'WalkLook']) { const f = fadeFor(a, b); expect(f).toBeGreaterThan(0.05); expect(f).toBeLessThan(0.5); }
  });
  it('phase matching keeps the cycle position across clips of different length', () => {
    expect(phaseMatchedTime(0.5, 1, 0.6)).toBeCloseTo(0.3); expect(phaseMatchedTime(2.25, 1, 0.8)).toBeCloseTo(0.2); expect(phaseMatchedTime(-0.25, 1, 1)).toBeCloseTo(0.75);
    expect(phaseMatchedTime(1, 0, 1)).toBe(0); expect(phaseMatchedTime(NaN, 1, 1)).toBe(0);
  });
});

describe('Damped', () => {
  it('reaches the target without overshoot, with no velocity jump when the target changes', () => {
    const d = new Damped(0); let max = 0, prev = d.x, maxStep = 0;
    for (let i = 0; i < 300; i++) { d.update(1, 12, 1 / 120); max = Math.max(max, d.x); maxStep = Math.max(maxStep, Math.abs(d.x - prev)); prev = d.x; }
    expect(max).toBeLessThanOrEqual(1 + 1e-9); expect(d.x).toBeCloseTo(1, 3);
    const v0 = d.v, gap = Math.abs(d.x - -1); d.update(-1, 12, 1 / 120); expect(Math.abs(d.v - v0)).toBeLessThanOrEqual(144 * gap / 120 * 1.1);   // velocity changes only by the spring's own acceleration: no instant jump
  });
  it('gives the same result whatever the step size', () => {
    const a = new Damped(0), b = new Damped(0); a.update(1, 9, 0.2); for (let i = 0; i < 20; i++) b.update(1, 9, 0.01);
    expect(a.x).toBeCloseTo(b.x, 6); expect(a.v).toBeCloseTo(b.v, 6);
    a.update(1, 9, 0); expect(a.x).toBeCloseTo(b.x, 6);
  });
});

describe('GaitFilter', () => {
  it('does not flicker around a threshold and follows real changes', () => {
    const g = new GaitFilter(); let flips = 0, last = false;
    for (let i = 0; i < 600; i++) { g.update(0.27 + 0.2 * Math.sin(i * 1.7), 1 / 60); if (g.moving !== last) { flips++; last = g.moving; } }
    expect(flips).toBeLessThanOrEqual(2);
    for (let i = 0; i < 120; i++) g.update(4, 1 / 60); expect(g.moving && g.fast).toBe(true);
    for (let i = 0; i < 120; i++) g.update(0, 1 / 60); expect(g.moving).toBe(false); expect(g.fast).toBe(false);
    g.update(NaN, 0.016); expect(Number.isFinite(g.speed)).toBe(true);
  });
});

describe('attack body weight', () => {
  it('is continuous from rest through the strike into the follow-through and back to rest', () => {
    expect(anticipation(0)).toBe(0); expect(anticipation(0.7)).toBeCloseTo(1); expect(anticipation(1)).toBeCloseTo(-0.45);
    expect(followThrough(0)).toBeCloseTo(anticipation(1)); expect(Math.abs(followThrough(1.2))).toBeLessThan(0.005);
    let prev = anticipation(0), jump = 0; for (let i = 1; i <= 400; i++) { const v = anticipation(i / 400); jump = Math.max(jump, Math.abs(v - prev)); prev = v; }
    expect(jump).toBeLessThan(0.05);
    prev = followThrough(0); jump = 0; for (let i = 1; i <= 400; i++) { const v = followThrough(i / 400 * 1.2); jump = Math.max(jump, Math.abs(v - prev)); prev = v; }
    expect(jump).toBeLessThan(0.05);
  });
});

describe('stagger lean', () => {
  it('rocks back, rebounds a little, and starts and ends at exactly upright', () => {
    expect(staggerLean(0, 0.26)).toBe(0); expect(staggerLean(0.26, 0.26)).toBe(0);
    let peak = 0, min = 0, prev = 0, jump = 0;
    for (let i = 0; i <= 260; i++) { const v = staggerLean(i / 1000, 0.26); peak = Math.max(peak, v); min = Math.min(min, v); jump = Math.max(jump, Math.abs(v - prev)); prev = v; }
    expect(peak).toBeCloseTo(1, 1); expect(min).toBeLessThan(-0.03); expect(min).toBeGreaterThan(-0.2); expect(jump).toBeLessThan(0.08);
  });
});

describe('animation level of detail', () => {
  it('updates close or busy characters every frame and far ones on a rotating schedule that still covers every frame slot', () => {
    expect(animStride(10, false)).toBe(1); expect(animStride(60, false)).toBe(2); expect(animStride(120, false)).toBe(3); expect(animStride(120, true)).toBe(1);
    for (const s of [2, 3] as const) { let due = 0; for (let slot = 0; slot < s; slot++) for (let f = 0; f < 60; f++) if (animDue(f, slot, s)) due++; expect(due).toBe(60); }
    expect(animDue(5, 0, 1)).toBe(true);
  });
});
