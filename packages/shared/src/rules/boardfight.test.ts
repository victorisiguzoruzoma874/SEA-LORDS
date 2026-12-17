import { describe, expect, it } from 'vitest';
import { SHIP_CLASSES } from '../balance.js';
import { SHIP_CLASS_ORDER } from '../types.js';
import { ENEMIES } from '../combat/enemies.js';
import { validateEnemy } from '../combat/enemies.js';
import {
  BOARD, boardBerthDistance, boardLanding, boardPartySize, boardScale, bossScale, defenderKinds, guardCount, guardsDuel, guardsSim, hullSections,
  localToWorld, raidPartySize, wavePlan, worldToLocal,
} from './boardfight.js';

describe('hull sections', () => {
  it('splits the bar into a big main section that drains first and a small boarding section at the end', () => {
    expect(hullSections(1)).toMatchObject({ main: 1, boarding: 1, inBoarding: false, split: 0.25 });
    expect(hullSections(0.5).main).toBeCloseTo(1 / 3, 5); expect(hullSections(0.5).boarding).toBe(1);
    const b = hullSections(0.25); expect(b.main).toBe(0); expect(b.boarding).toBe(1); expect(b.inBoarding).toBe(true);
    expect(hullSections(0.1).boarding).toBeCloseTo(0.4, 5); expect(hullSections(0.1).inBoarding).toBe(true);
    expect(hullSections(0.26).inBoarding).toBe(false);
    expect(hullSections(Number.NaN)).toMatchObject({ main: 0, boarding: 0 });
  });
});

describe('strength scaling', () => {
  it('fields 5..10 defenders, rising with the ship class', () => {
    const sizes = SHIP_CLASS_ORDER.map(boardPartySize);
    expect(sizes[0]).toBe(5); expect(sizes.at(-1)).toBe(10);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeGreaterThanOrEqual(sizes[i - 1]!);
    for (const c of SHIP_CLASS_ORDER) { expect(defenderKinds(c)).toHaveLength(boardPartySize(c)); expect(defenderKinds(c)).toEqual(defenderKinds(c)); }
  });
  it('bigger ships hit harder, have tougher crews, and the captain is tougher than any of them', () => {
    expect(boardScale('sovereign').hp).toBeGreaterThan(boardScale('light_skiff').hp);
    expect(boardScale('sovereign').dmg).toBeGreaterThan(boardScale('light_skiff').dmg);
    expect(bossScale('sovereign').hp).toBeGreaterThan(boardScale('sovereign').hp);
    expect(ENEMIES.ship_captain.hp).toBeGreaterThan(ENEMIES.boarder_brute.hp * 2);
    expect(ENEMIES.ship_captain.attacks.length).toBeGreaterThan(ENEMIES.boarder.attacks.length + 2);
  });
  it('only the bigger ships field brutes', () => {
    expect(defenderKinds('light_skiff')).not.toContain('boarder_brute');
    expect(defenderKinds('sovereign').filter(k => k === 'boarder_brute')).toHaveLength(2);
  });
  it('the new archetypes pass the combat validation rules', () => {
    for (const id of ['boarder', 'boarder_stabber', 'boarder_brute', 'ship_captain'] as const) expect(validateEnemy(ENEMIES[id])).toEqual([]);
  });
});

describe('waves', () => {
  it('splits into waves of at most three and covers everyone exactly', () => {
    for (let n = 5; n <= 10; n++) { const w = wavePlan(n); expect(w.reduce((a, k) => a + k, 0)).toBe(n); expect(Math.max(...w)).toBeLessThanOrEqual(3); expect(Math.max(...w)).toBeLessThanOrEqual(BOARD.maxAlive); }
    expect(wavePlan(0)).toEqual([]);
  });
});

describe('geometry', () => {
  it('berths hulls a rail-gap apart, much closer than the collision circles', () => {
    const d = boardBerthDistance('light_skiff', 'sovereign');
    const half = (SHIP_CLASSES.light_skiff.beam + SHIP_CLASSES.sovereign.beam) / 2;
    expect(d).toBeGreaterThan(half * 0.8); expect(d).toBeLessThan(half + 4);
  });
  it('lands you inside the rail, on the side your ship lies', () => {
    expect(boardLanding('storm_brig', 1).x).toBeGreaterThan(0); expect(boardLanding('storm_brig', -1).x).toBeLessThan(0);
    expect(Math.abs(boardLanding('storm_brig', 1).x)).toBeLessThan(SHIP_CLASSES.storm_brig.beam / 2);
  });
  it('local <-> world round-trips at any heading', () => {
    const ship = { x: 12, z: -7, heading: 1.1 }, p = { x: 2.5, z: -4 };
    const w = localToWorld(ship, p), l = worldToLocal(ship, w);
    expect(l.x).toBeCloseTo(p.x, 6); expect(l.z).toBeCloseTo(p.z, 6);
    expect(localToWorld({ x: 0, z: 0, heading: 0 }, { x: 0, z: 5 })).toEqual({ x: 0, z: 5 });
  });
});

describe('your guards', () => {
  it('always leave 2..5 guards, and the small ships are never raided', () => {
    expect(guardCount(0, 0)).toBe(2); expect(guardCount(9, 4)).toBe(5); expect(guardCount(2, 1)).toBe(3);
    expect(raidPartySize('light_skiff')).toBe(0); expect(raidPartySize('sovereign')).toBeGreaterThan(0);
  });
  it('the duel is deterministic, and numbers decide it', () => {
    expect(guardsDuel(5, 1).guardsWin).toBe(true); expect(guardsDuel(2, 6).guardsWin).toBe(false);
    expect(guardsDuel(4, 2)).toEqual(guardsDuel(4, 2));
    const s = guardsSim(4, 2, 0); expect(s.guards).toBe(4); expect(s.raiders).toBe(2);
    expect(guardsSim(4, 2, 1000).raiders === 0 || guardsSim(4, 2, 1000).guards === 0).toBe(true);
  });
});
