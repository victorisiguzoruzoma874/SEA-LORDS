import { describe, expect, it } from 'vitest';
import {
  ARENA_WALL_MARGIN, EMPRESS_HEIGHT, EMPRESS_SCALE, EMPRESS_WINGSPAN, approach, castEnvelope, clipWeights, empressFloat, floatReach, hoverHeight, featherAt, featherFlights, idleFlapWeight, moveFlap, moveLean, orbPosition, planBossEvent, spikeEnvelope, turnToward, type V3,
} from './empress-motion';
import { EmpressView } from './empress-view';
import { SLAM_ATTACK, SLAM_REST, planBossEvent as planEv, slamRecover, slamWind } from './empress-motion';
import { dissolve, lunge, swingPose, IDLE_ARMS, WINDUP, STRIKE_END } from './wraith-swing';

describe('size', () => {
  it('is a towering boss that still fits the 34 m arena', () => {
    expect(EMPRESS_HEIGHT).toBeGreaterThan(5.5); expect(EMPRESS_WINGSPAN).toBeGreaterThanOrEqual(14);
    expect(EmpressView.fitsArena(34)).toBe(true);
    expect(EMPRESS_WINGSPAN / 2 + floatReach(4) + ARENA_WALL_MARGIN).toBeLessThanOrEqual(34);
  });
  it('hover keeps her crown well below the roof, and she floats low like the ghosts', () => {
    for (const gap of [14, 20, 30, 60]) { const h = hoverHeight(gap); expect(h + EMPRESS_HEIGHT).toBeLessThanOrEqual(gap - 2); expect(h).toBeGreaterThanOrEqual(0.6); }
    expect(hoverHeight(60)).toBeCloseTo(EMPRESS_SCALE, 5);
  });
});

describe('float', () => {
  it('stays inside the drift radius, bobs slowly and never snaps', () => {
    let prev = empressFloat(0), maxV = 0, maxY = 0;
    for (let i = 1; i <= 4000; i++) {
      const f = empressFloat(i * 0.05);
      expect(Math.hypot(f.x, f.z)).toBeLessThanOrEqual(4 * Math.SQRT2 + 1e-9);
      expect(Math.abs(f.x)).toBeLessThanOrEqual(floatReach(4) + 1e-9);
      maxV = Math.max(maxV, Math.hypot(f.x - prev.x, f.z - prev.z) / 0.05); maxY = Math.max(maxY, Math.abs(f.y));
      expect(Math.abs(f.y - prev.y)).toBeLessThan(0.1); expect(Math.abs(f.pitch)).toBeLessThan(0.12); expect(Math.abs(f.roll)).toBeLessThan(0.12);
      prev = { ...f };
    }
    expect(maxV).toBeLessThan(2);          // a lazy drift: under 2 m/s
    expect(maxY).toBeLessThan(0.6 * EMPRESS_SCALE);
  });
});

describe('blend helpers never snap', () => {
  it('approach and turnToward move at most rate*dt and arrive', () => {
    let v = 0; for (let i = 0; i < 100; i++) { const n = approach(v, 1, 0.22, 0.05); expect(n - v).toBeLessThanOrEqual(0.011 + 1e-9); v = n; }
    expect(approach(0.99, 1, 0.22, 0.5)).toBe(1);
    expect(turnToward(3.0, -3.0, 1, 0.1)).toBeGreaterThan(3.0);              // the short way round (through pi)
    expect(Math.abs(turnToward(0, 1, 0.9, 0.1))).toBeCloseTo(0.09, 6);
  });
  it('clip weights sum to one; the idle flap weight stays in range and is slow', () => {
    for (const [f, c] of [[0, 0], [0.5, 0.3], [1, 1], [0.2, 0.9]]) { const w = clipWeights(f, c); expect(w.hover + w.flap + w.cast).toBeCloseTo(1, 9); }
    let prev = idleFlapWeight(0);
    for (let i = 1; i < 2000; i++) { const w = idleFlapWeight(i * 0.05); expect(w).toBeGreaterThan(0.05); expect(w).toBeLessThan(0.95); expect(Math.abs(w - prev)).toBeLessThan(0.02); prev = w; }
  });
  it('the cast envelope eases in and out of a one-shot clip', () => {
    expect(castEnvelope(0, 2)).toBe(0); expect(castEnvelope(1, 2)).toBe(1); expect(castEnvelope(2, 2)).toBe(0);
    let prev = 0; for (let t = 0; t <= 2; t += 0.01) { const e = castEnvelope(t, 2); expect(Math.abs(e - prev)).toBeLessThan(0.05); prev = e; }
  });
});

describe('boss events -> light effects', () => {
  const marks = [{ x: 1, z: 2 }, { x: -3, z: 4 }, { x: 5, z: -6 }];
  it('light_orbs: cast, one sigil per mark at the right place and radius, alternating hands', () => {
    const p = planBossEvent({ t: 'telegraph', attack: 'light_orbs', seconds: 1.1, radius: 2.2, rMark: 2.2, marks });
    expect(p.cast).toBe(true); expect(p.sigils).toHaveLength(3); expect(p.strike).toBe(false);
    p.sigils.forEach((s, i) => { expect([s.x, s.z]).toEqual([marks[i].x, marks[i].z]); expect(s.r).toBe(2.2); expect(s.seconds).toBe(1.1); expect(s.hand).toBe(i % 2); });
  });
  it('light_volley: six sigils', () => {
    const six = Array.from({ length: 6 }, (_, i) => ({ x: i, z: -i }));
    expect(planBossEvent({ t: 'telegraph', attack: 'light_volley', seconds: 1.3, radius: 2, rMark: 2, marks: six }).sigils).toHaveLength(6);
  });
  it('strike: orbs fly to the same marks', () => {
    const p = planBossEvent({ t: 'strike', attack: 'light_orbs', radius: 2.2, rMark: 2.2, marks });
    expect(p.strike).toBe(true); expect(p.marks).toEqual(marks); expect(p.sigils).toHaveLength(0);
  });
  it('nova: a charge without marks, then a strike of the same radius', () => {
    const t = planBossEvent({ t: 'telegraph', attack: 'radiant_nova', seconds: 1.8, radius: 7 });
    expect(t.cast).toBe(true); expect(t.nova).toEqual({ radius: 7, seconds: 1.8 }); expect(t.sigils).toHaveLength(0);
    const s = planBossEvent({ t: 'strike', attack: 'radiant_nova', radius: 7 });
    expect(s.strike).toBe(true); expect(s.nova?.radius).toBe(7);
  });
  it('intro rises (no cast, no sigils); phase casts; defeated dissolves; null does nothing', () => {
    expect(planBossEvent({ t: 'telegraph', attack: 'intro', seconds: 2, radius: 0 })).toMatchObject({ cast: false, flapBoost: 2, sigils: [] });
    expect(planBossEvent({ t: 'phase', phase: 2 }).cast).toBe(true);
    expect(planBossEvent({ t: 'defeated' }).defeat).toBe(true);
    expect(planBossEvent(null)).toMatchObject({ cast: false, strike: false, defeat: false });
  });
  it('orb path is continuous across rise -> hold -> fly and ends on the mark', () => {
    const hand: V3 = [0, 8, 0], hover: V3 = [2, 10, 1], mark: V3 = [9, 0.5, 4];
    const d = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    expect(d(orbPosition('rise', 0, hand, hover, mark), hand)).toBeLessThan(1e-9);
    expect(d(orbPosition('rise', 1, hand, hover, mark), orbPosition('hold', 0, hand, hover, mark, 0))).toBeLessThan(1e-9);
    expect(d(orbPosition('hold', 0, hand, hover, mark, 0), orbPosition('fly', 0, hand, hover, mark))).toBeLessThan(1e-9);
    expect(d(orbPosition('fly', 1, hand, hover, mark), mark)).toBeLessThan(1e-9);
    let prev = orbPosition('fly', 0, hand, hover, mark); for (let k = 1; k <= 50; k++) { const p = orbPosition('fly', k / 50, hand, hover, mark); expect(d(p, prev)).toBeLessThan(1); prev = p; }
  });
});

describe('ghost swing', () => {
  it('rises and draws back in the wind-up, sweeps across at the strike, recovers to idle, continuously', () => {
    const at = (u: number) => swingPose(u);
    expect(at(0)).toEqual([...IDLE_ARMS]); expect(at(1)).toEqual([...IDLE_ARMS]);
    expect(at(WINDUP)[1]).toBeGreaterThan(1);                  // arms wide
    expect(at(WINDUP)[0]).toBeLessThan(0);                     // drawn back
    expect(at(STRIKE_END)[1]).toBeLessThan(0);                 // hands crossed after the sweep
    let prev = at(0);
    for (let i = 1; i <= 500; i++) { const p = at(i / 500); for (let k = 0; k < 4; k++) expect(Math.abs(p[k] - prev[k])).toBeLessThan(0.25); prev = [...p]; }
    const sweep = at(STRIKE_END)[1] - at(WINDUP)[1]; expect(sweep).toBeLessThan(-1.5);   // a wide arc
    expect(lunge(WINDUP)).toBeLessThan(0); expect(lunge(STRIKE_END)).toBeGreaterThan(0.9); expect(lunge(1)).toBe(0);
  });
  it('dissolve fades, sinks and finishes', () => {
    expect(dissolve(0)).toEqual({ alpha: 1, sink: 0, burst: 0 });
    const e = dissolve(10); expect(e.alpha).toBe(0); expect(e.sink).toBeGreaterThan(1);
  });
});

describe('feather volley (ranged skill)', () => {
  const origin = { x: 0, z: 0 }, marks = [1, 2, 3, 4, 5].map(i => ({ x: 3 * i, z: 0 }));
  it('telegraph: cast + a sigil per mark with no orbs; strike: feathers, not orbs', () => {
    const t = planBossEvent({ t: 'telegraph', attack: 'feather_volley', seconds: 1.4, radius: 1.6, rMark: 1.6, marks });
    expect(t.cast).toBe(true); expect(t.sigils).toHaveLength(5); expect(t.sigils.every(s => !s.orb && s.r === 1.6 && s.seconds === 1.4)).toBe(true); expect(t.feathers).toBe(true);
    const s = planBossEvent({ t: 'strike', attack: 'feather_volley', radius: 1.6, rMark: 1.6, marks });
    expect(s.strike).toBe(true); expect(s.feathers).toBe(true); expect(s.marks).toEqual(marks);
    expect(planBossEvent({ t: 'strike', attack: 'light_orbs', radius: 2.2, marks }).feathers).toBe(false);
    expect(planBossEvent({ t: 'telegraph', attack: 'light_orbs', seconds: 1, radius: 2.2, marks }).sigils.every(x => x.orb)).toBe(true);
  });
  it('a pos event changes nothing', () => { expect(planBossEvent({ t: 'pos', yaw: 1, speed: 2 } as never)).toMatchObject({ cast: false, strike: false, sigils: [], feathers: false }); });
  it('one feather per mark, nearest first, all away within 0.2 s, on one or two lines', () => {
    const f = featherFlights(origin, [0, 5, 0], marks, 0);
    expect(f).toHaveLength(5); expect(new Set(f.map(x => x.line)).size).toBe(1);
    expect(f[0]!.delay).toBe(0); expect(Math.max(...f.map(x => x.delay))).toBeCloseTo(0.2); for (let i = 1; i < f.length; i++) expect(f[i]!.to[0]).toBeGreaterThan(f[i - 1]!.to[0]);
    const two = featherFlights(origin, [0, 5, 0], [{ x: 3, z: 0 }, { x: 6, z: 0 }, { x: 0, z: 4 }, { x: 0, z: 8 }, { x: 0, z: 12 }], 0);
    expect(new Set(two.map(x => x.line)).size).toBe(2);
  });
  it('a feather starts at the launch point, ends on the mark and arcs between', () => {
    const f = featherFlights(origin, [0, 5, 0], marks, 1)[0]!, a = featherAt(f, 0), b = featherAt(f, 1), m = featherAt(f, 0.5);
    expect(a).toEqual([0, 5, 0]); expect(b[0]).toBeCloseTo(f.to[0]); expect(b[1]).toBeCloseTo(1.5); expect(m[1]).toBeGreaterThan((5 + 1.5) / 2);
  });
  it('spike envelope rises, holds and sinks; lean / flap grow with speed', () => {
    expect(spikeEnvelope(0)).toBe(0); expect(spikeEnvelope(0.3)).toBe(1); expect(spikeEnvelope(1.5)).toBe(0);
    expect(moveLean(0)).toBe(0); expect(moveLean(3.5)).toBeGreaterThan(0.1); expect(moveFlap(99)).toBeCloseTo(0.35);
  });
});

describe('the staff slam (staff_slam)', () => {
  const landing = { x: 4, z: 9, radius: 6.5 };
  it('plans a wind-up (sigils on the marks, no orbs) and then the blow on the landing', () => {
    const marks = [{ x: 1, z: 1 }, { x: 2, z: 2 }, { x: 4, z: 9 }];
    const tel = planEv({ t: 'telegraph', attack: SLAM_ATTACK, seconds: 1.7, radius: 2.6, rMark: 2.6, marks, landing });
    expect(tel.slam).toEqual({ x: 4, z: 9, radius: 6.5, seconds: 1.7 });
    expect(tel.sigils).toHaveLength(3); expect(tel.sigils.every(s => !s.orb)).toBe(true); expect(tel.cast).toBe(false);
    const hit = planEv({ t: 'strike', attack: SLAM_ATTACK, radius: 2.6, marks, landing: { ...landing, damage: 30 } });
    expect(hit.slamStrike).toEqual({ x: 4, z: 9, radius: 6.5 }); expect(hit.strike).toBe(true); expect(hit.feathers).toBe(false);
  });
  it('the wind-up floats her down on the target, rises and leans back, then the staff falls: the lowest and most forward lean is exactly at the blow', () => {
    const T = 1.7, at = (t: number) => slamWind(t, T);
    expect(at(0).slide).toBeCloseTo(0, 5); expect(at(T).slide).toBeCloseTo(1, 5);
    const peak = at(T * 0.85); expect(peak.lift).toBeGreaterThan(2.5); expect(peak.pitch).toBeLessThan(-0.3); expect(peak.charge).toBeGreaterThan(0.9);
    const end = at(T); expect(end.lift).toBeCloseTo(-2, 5); expect(end.pitch).toBeGreaterThan(0.3);   // -2 = the staff's tip is in the floor
    let prev = at(T * 0.88).lift; for (let t = T * 0.9; t <= T; t += T * 0.02) { const l = at(t).lift; expect(l).toBeLessThanOrEqual(prev + 1e-9); prev = l; }   // the fall never goes back up
    for (let t = 0; t <= T; t += 0.05) { const q = at(t); for (const v of [q.slide, q.lift, q.pitch, q.roll, q.glow, q.ripple, q.charge]) expect(Number.isFinite(v)).toBe(true); }
  });
  it('after the blow she holds the pose, rebounds a little, then floats back up and back to her place', () => {
    expect(slamRecover(0).slide).toBeCloseTo(1, 5); expect(slamRecover(0).lift).toBeCloseTo(-2, 1);
    expect(slamRecover(0.2).lift).toBeLessThan(-1.5);   // still down
    const done = slamRecover(2.4); expect(done.slide).toBeCloseTo(0, 2); expect(Math.abs(done.lift)).toBeLessThan(0.1); expect(done.pitch).toBeCloseTo(0, 1);
    expect(slamRecover(0.05).glow).toBeGreaterThan(SLAM_REST.glow + 1);   // the flare of light at the impact, then it settles
    expect(slamRecover(3).glow).toBeCloseTo(SLAM_REST.glow, 1);
  });
});

import { shardTimeline as _shardTimeline } from './empress-motion';
describe('shardTimeline', () => {
  it('the last shard lands exactly at the strike, earlier ones just before, none leaves before 0.05 s', () => {
    const tl = _shardTimeline(1.4, 5);
    expect(tl).toHaveLength(5);
    const land = tl.map(b => b.delay + b.dur);
    expect(land[4]).toBeCloseTo(1.4, 6); expect(land[0]).toBeCloseTo(1.4 - 4 * 0.05, 6);
    for (const b of tl) { expect(b.delay).toBeGreaterThanOrEqual(0.05); expect(b.dur).toBeGreaterThan(0.1); }
  });
  it('a very short telegraph still gives every shard a legal flight', () => {
    for (const b of _shardTimeline(0.3, 3)) { expect(b.delay).toBeGreaterThanOrEqual(0.05); expect(b.dur).toBeGreaterThanOrEqual(0.12); }
    expect(_shardTimeline(1, 0)).toEqual([]);
  });
});
