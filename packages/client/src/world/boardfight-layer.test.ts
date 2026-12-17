import { describe, expect, it } from 'vitest';
import { BOARD, SHIP_CLASSES, boardLanding, boardTakeoff, guardsSim, localToWorld, worldToLocal, type BoardPhase } from '@ahoy/shared';
import {
  LEAP_ARC_M, LEAP_RUN_SEC, LEAP_VIS_SEC, arcPoint, duelAt, duelDeaths, fallK, figureSite, guardSpot, handoverPose, invaderCount, leapStage,
  raiderSpot, replacesCrew, slaughterDeath, walkShipId, walkerLive,
} from './boardfight-layer';

const PHASES: BoardPhase[] = ['approach', 'leap', 'fight', 'boss_intro', 'boss', 'victory', 'return', 'down', 'raid', 'slaughter', 'lost', 'done'];

describe('walk ship selection', () => {
  const fight = (phase: BoardPhase) => ({ shipId: 'enemy', phase, pos: [1, 2, 0] as [number, number, number], corr: 0, hp: 100, maxHp: 100, wave: 1, waves: 3, left: 5 });
  it('is your own ship without a fight and during the approach / return', () => {
    expect(walkShipId(null)).toBeNull();
    expect(walkShipId({ shipId: 'home', fight: null })).toBe('home');
    expect(walkShipId({ shipId: 'home', fight: fight('approach') })).toBe('home');
    expect(walkShipId({ shipId: 'home', fight: fight('return') })).toBe('home');
  });
  it('is the enemy ship from the leap until you are back', () => {
    for (const p of ['leap', 'fight', 'boss_intro', 'boss', 'victory', 'down', 'raid', 'slaughter', 'lost'] as BoardPhase[]) expect(walkShipId({ shipId: 'home', fight: fight(p) })).toBe('enemy');
  });
  it('only the live phases hand control to the walker', () => {
    expect(PHASES.filter(walkerLive)).toEqual(['fight', 'boss_intro', 'boss']);
    expect(figureSite('approach')).toBeNull();
    expect(replacesCrew('approach')).toBe(false);
    expect(replacesCrew('leap')).toBe(true);
  });
});

describe('leap', () => {
  it('arcs from a to b and peaks mid-flight', () => {
    const a = { x: 0, y: 2, z: 0 }, b = { x: 10, y: 1, z: 4 };
    expect(arcPoint(a, b, 0)).toEqual(a);
    expect(arcPoint(a, b, 1).x).toBeCloseTo(10); expect(arcPoint(a, b, 1).y).toBeCloseTo(1); expect(arcPoint(a, b, 1).z).toBeCloseTo(4);
    const m = arcPoint(a, b, 0.5);
    expect(m.y).toBeCloseTo(1.5 + LEAP_ARC_M, 6);
    expect(m.x).toBeCloseTo(5);
    expect(arcPoint(a, b, 2).x).toBeCloseTo(10); // clamped
  });
  it('runs to the rail, arcs, and is done before the server leaves the leap phase', () => {
    expect(leapStage(0).stage).toBe('run');
    expect(leapStage(LEAP_RUN_SEC).stage).toBe('arc');
    expect(leapStage(LEAP_RUN_SEC).k).toBeCloseTo(0);
    const mid = leapStage((LEAP_RUN_SEC + LEAP_VIS_SEC) / 2);
    expect(mid.stage === 'arc' && mid.k).toBeCloseTo(0.5, 6);
    expect(leapStage(LEAP_VIS_SEC).stage).toBe('done');
    expect(LEAP_VIS_SEC).toBeLessThan(BOARD.leapSec);
  });
  it('takeoff and landing map across the berth: the rail faces the prize, the landing is its near rail', () => {
    for (const side of [1, -1] as const) {
      const home = { x: 0, z: 0, heading: 0.7 }, tc = 'merchant_galleon' in SHIP_CLASSES ? 'merchant_galleon' : 'storm_brig';
      const tgtCls = tc as keyof typeof SHIP_CLASSES;
      // A prize berthed so that the home ship lies on its `side`: put the target at the mirror of the berth distance.
      const d = (SHIP_CLASSES.light_skiff.beam + SHIP_CLASSES[tgtCls].beam) / 2 * 0.9 + BOARD.railGap;
      const target = { ...localToWorld({ ...home, x: 0, z: 0 }, { x: -side * d, z: 0 }), heading: home.heading };
      const tk = boardTakeoff('light_skiff', side), land = boardLanding(tgtCls, side);
      expect(Math.sign(tk.x)).toBe(-side);              // the rail facing the prize
      expect(Math.sign(land.x)).toBe(side);             // the target's rail facing you
      // In the target's frame, your ship is at +side, so your rail (takeoff) is closer to the target than your centre line.
      const railOnTarget = worldToLocal(target, localToWorld(home, tk));
      expect(Math.sign(railOnTarget.x)).toBe(side);
      expect(Math.abs(railOnTarget.x)).toBeLessThan(d);
      expect(Math.abs(railOnTarget.x - land.x)).toBeLessThan(d); // a leap, not a flight
    }
  });
});

describe('hand-over to the walker', () => {
  it('starts from the server position until the walker has a pose, then follows it', () => {
    const f = { pos: [3, -1, 0.5] as [number, number, number] };
    expect(handoverPose(f, null)).toEqual({ x: 3, z: -1, yaw: 0.5 });
    expect(handoverPose(f, { x: 4, z: 0, yaw: 1 })).toEqual({ x: 4, z: 0, yaw: 1 });
  });
  it('the scripted arc ends exactly on the landing spot the walker starts from', () => {
    const rail = { x: 5, y: 3, z: 1 }, land = { x: 9, y: 2.2, z: -0.4 };
    const end = arcPoint(rail, land, leapStage(LEAP_VIS_SEC - 1e-9).k);
    expect(end.x).toBeCloseTo(land.x, 3); expect(end.y).toBeCloseTo(land.y, 2); expect(end.z).toBeCloseTo(land.z, 3);
  });
});

describe('guards and the counter-boarding duel', () => {
  it('guards stand in a row on the rail side facing the prize; raiders land next to them facing back', () => {
    for (const side of [1, -1] as const) {
      const n = 4, c = SHIP_CLASSES.coastal_cutter ?? SHIP_CLASSES.light_skiff;
      void c;
      const gs = Array.from({ length: n }, (_, j) => guardSpot('light_skiff', side, j, n));
      expect(new Set(gs.map((g) => g.z)).size).toBe(n);
      for (const g of gs) { expect(Math.sign(g.x)).toBe(-side); expect(Math.sin(g.yaw)).toBeCloseTo(-side, 6); }
      const r = raiderSpot('light_skiff', side, 1, n);
      expect(Math.abs(r.x)).toBeGreaterThan(Math.abs(gs[1].x));      // nearer the rail they came over
      expect(r.z).toBeCloseTo(gs[1].z, 6);
      expect(Math.sin(r.yaw)).toBeCloseTo(side, 6);
    }
  });
  it('alive counts follow guardsSim and agree with the death times', () => {
    const g0 = 4, r0 = 3;
    const d = duelDeaths(g0, r0);
    const end = guardsSim(g0, r0, 1e5);
    expect(g0 - d.guards.length).toBe(end.guards);
    expect(r0 - d.raiders.length).toBe(end.raiders);
    for (const t of [0, 1, 3, 6, 10, 30]) {
      const a = duelAt(g0, r0, t);
      expect(a.guards).toBe(g0 - d.guards.filter((x) => x <= t + 1e-9).length);
      expect(a.raiders).toBe(r0 - d.raiders.filter((x) => x <= t + 1e-9).length);
    }
    expect(d.guards.every((x, i, arr) => i === 0 || x >= arr[i - 1])).toBe(true);
  });
  it('a lone guard against a party loses; two guards against one raider both survive', () => {
    expect(duelAt(1, 3, 1e5).guards).toBe(0);
    expect(duelAt(2, 1, 1e5)).toEqual({ guards: 2, raiders: 0 });
  });
  it('slaughter drops the guards one after another inside the phase, and invaders are 2..5', () => {
    const times = [0, 1, 2].map((k) => slaughterDeath(k, 3));
    expect(times[0]).toBeGreaterThan(0);
    expect(times[2]).toBeLessThan(BOARD.slaughterSec);
    expect(times[1]).toBeGreaterThan(times[0]); expect(times[2]).toBeGreaterThan(times[1]);
    for (const s of [0, 0.3, 0.99, 5, -1]) { const n = invaderCount(s); expect(n).toBeGreaterThanOrEqual(2); expect(n).toBeLessThanOrEqual(5); }
    expect(fallK(1, 1)).toBe(0); expect(fallK(2, 1)).toBe(1); expect(fallK(1.2, 1)).toBeGreaterThan(0);
  });
});

describe('the enemies\' floor (regression: defenders were drawn on the seabed)', () => {
  it('stays set after update() while the fight is live, so EnemyViews can stand defenders on the deck', async () => {
    const THREE = await import('three');
    const { BoardFightLayer } = await import('./boardfight-layer');
    const { setEnemyGroundOverride } = await import('./enemies-view');
    const scene = new THREE.Scene();
    const layer = new BoardFightLayer(scene);
    const mkRef = (x: number, z: number) => ({ x, z, heading: 0, vis: { body: new THREE.Group(), deckAt: () => 9.5 } });
    const target = mkRef(0, 30), home = mkRef(0, 0);
    for (const r of [target, home]) r.vis.body.position.set(r.x, 0, r.z);
    const bf = { phase: 'fight', phaseSec: 5, approachSec: 4, seed: 0.5, byPlayerId: 'me', homeShipId: 'h', side: 1, wave: 1, waves: 3, left: 9, total: 9, guards: 2, guardsMax: 2, raiders: 0, look: 0 } as never;
    const ships = [{ id: 't', shipClass: 'storm_brig', boardFight: bf }, { id: 'h', shipClass: 'light_skiff' }] as never;
    const fx = { puff: () => {}, spark: () => {}, burst: () => {} } as never;
    const frame = { t: 1, dt: 0.05, quality: 'low', myPlayerId: 'me', fight: { shipId: 't', phase: 'fight', pos: [0, 0, 0], corr: 0, hp: 100, maxHp: 100, wave: 1, waves: 3, left: 9 }, ship: (id: string) => (id === 't' ? target : id === 'h' ? home : null), factionOf: () => 'npc', fx, drive: null, homeFigure: () => null, hidden: false } as never;
    try { layer.update(ships, frame); } catch { /* figure construction needs assets; only the floor matters here */ }
    expect(layer.deckWorldY(0, 30)).toBeCloseTo(9.5, 3);
    layer.update([], frame);
    expect(layer.deckWorldY(0, 30)).toBeNull();
    layer.dispose(); setEnemyGroundOverride(null);
  });
});
