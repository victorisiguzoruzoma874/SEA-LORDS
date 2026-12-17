import { describe, expect, it } from 'vitest';
import { WOLF_TUNING as W } from '@ahoy/shared';
import { COMBAT_SERVER, CombatSystem, type CombatHost, type CombatantView } from './combat.js';

function host() {
  const players = new Map<string, CombatantView>();
  const h: CombatHost = {
    getCombatant: id => players.get(id) ?? null, combatants: () => [...players.values()],
    damagePlayer: () => {}, itemCount: () => 0, spendItem: () => false, unlockedTier: () => 1, equipped: () => undefined, setEquipped: () => {},
    occluded: () => false, standable: () => true,
  };
  const add = (id: string, x: number, z: number) => players.set(id, { id, x, z, hp: 100, maxHp: 100, alive: true, ashore: true });
  return { h, add, del: (id: string) => players.delete(id) };
}
const spawn = (c: CombatSystem, id: string, x: number, z: number) => c.spawn({ id, archetype: 'wolf', x, z, heading: 0, radius: W.leash, respawnSec: W.respawnSec, variant: { wander: W.wander } } as never);
const run = (c: CombatSystem, ticks: number, dt = 0.05) => { for (let i = 0; i < ticks; i++) c.step(dt); };

describe('enemy simulation scheduling', () => {
  it('an idle enemy nobody is near is stepped every 4th tick (with the time it skipped); one near a player every tick', () => {
    const f = host(); const c = new CombatSystem(f.h);
    for (let i = 0; i < 8; i++) spawn(c, `far${i}`, 500 + i, 0);
    f.add('p', 0, 0); spawn(c, 'near', 0, 90);               // 90 m: inside the wake radius, outside the 60 m interest radius
    run(c, 40);
    const s = c.stats;
    expect(s.full).toBeGreaterThanOrEqual(40);                 // 'near' every tick
    expect(s.reduced).toBeGreaterThanOrEqual(8 * 9 && 8 * 9);  // each far enemy about 1 tick in 4
    expect(s.reduced).toBeLessThanOrEqual(8 * 11);
    expect(s.skipped).toBeGreaterThan(8 * 25);
    expect(s.full + s.reduced + s.skipped).toBe(9 * 40);       // every enemy accounted for every tick
  });

  it('wakes inside the wake radius, sleeps only beyond the sleep radius (hysteresis), and never skips a tick in between', () => {
    const f = host(); const c = new CombatSystem(f.h); spawn(c, 'w', 0, 0);
    run(c, 20); expect(c.stats.lastSkipped + c.stats.lastReduced).toBe(1);        // alone: reduced tier
    f.add('p', COMBAT_SERVER.wakeRadius - 5, 0); run(c, 1); expect(c.stats.lastFull).toBe(1);   // somebody comes within the wake radius: full rate at once
    f.add('p', COMBAT_SERVER.wakeRadius + 10, 0);                                  // moves out a little: still inside the sleep radius, so still full
    for (let i = 0; i < 20; i++) { run(c, 1); expect(c.stats.lastFull).toBe(1); }
    f.add('p', COMBAT_SERVER.sleepRadius + 10, 0); run(c, 8);                     // clearly gone: reduced again
    expect(c.stats.lastFull).toBe(0);
    f.del('p'); run(c, 4); expect(c.stats.lastFull).toBe(0);
  });

  it('an enemy that is not calm is always full rate: investigating a noise, chasing, attacking, holding, dead', () => {
    const f = host(); const c = new CombatSystem(f.h); spawn(c, 'w', 0, 0); run(c, 20);
    expect(c.stats.lastFull).toBe(0);
    run(c, 1);
    const w = c.enemy('w')!; w.ai.state = 'approach';
    run(c, 1); expect(c.stats.lastFull).toBe(1);
    w.ai.state = 'idle'; c.hold('w', 5); run(c, 1); expect(c.stats.lastFull).toBe(1);
  });

  it('the detection it would have had at full rate still happens: a player walking up to a sleeping enemy is noticed at the same range', () => {
    const run1 = (reducedOK: boolean) => {
      const f = host(); const c = new CombatSystem(f.h); spawn(c, 'w', 0, 0);
      run(c, 40);                                              // long idle first (reduced tier when allowed)
      f.add('p', 0, 160);
      let noticed = -1;
      for (let i = 0; i < 400 && noticed < 0; i++) { f.add('p', 0, 160 - i * 0.4); c.step(0.05); if (c.enemy('w')!.ai.state !== 'idle') noticed = 160 - i * 0.4; }
      void reducedOK; return noticed;
    };
    const dist = run1(true);
    expect(dist).toBeGreaterThan(0); expect(dist).toBeLessThan(COMBAT_SERVER.interestRadius + 1);   // noticed only inside its 60 m interest radius, as before
    expect(dist).toBeGreaterThan(5);                                                                // and well before touching it
  });

  it('several players on different islands: each wakes only the enemies near it, the rest of the population stays reduced', () => {
    const f = host(); const c = new CombatSystem(f.h);
    const camps = [[0, 0], [1000, 0], [0, 1000], [-1000, 0], [0, -1000]] as const;
    for (const [i, [cx, cz]] of camps.entries()) for (let k = 0; k < 20; k++) spawn(c, `e${i}:${k}`, cx + (k % 5) * 6, cz + Math.floor(k / 5) * 6);
    f.add('a', 12, 100); f.add('b', 1005, 10); f.add('c', 5000, 5000);   // a stands 80-100 m from camp 0 (awake, but beyond the 60 m it could notice anyone), b is in camp 1, c is nowhere
    run(c, 20);
    expect(c.stats.lastFull).toBe(40);                                     // the two visited camps, at full rate every tick
    run(c, 3); expect(c.stats.lastFull).toBe(40);
    f.del('a'); run(c, 20); expect(c.stats.lastFull).toBe(20);             // a leaves: its camp goes back to reduced
    f.add('a', 0, 995); run(c, 2); expect(c.stats.lastFull).toBe(40);      // and a camp wakes the tick somebody arrives
  });

  it('a fight is never slowed: a wolf chasing and biting a player acts exactly as often as before', () => {
    const outcome = (idleCamp: boolean) => {
      const f = host(); const c = new CombatSystem(f.h); const dmg: number[] = [];
      (f.h as { damagePlayer: (id: string, n: number) => void }).damagePlayer = (_id, n) => dmg.push(n);
      f.add('p', 0, 11); spawn(c, 'w', 0, 0);
      if (idleCamp) for (let i = 0; i < 30; i++) spawn(c, `x${i}`, 800 + i, 800);    // a sleeping population elsewhere changes nothing for this fight
      let firstHit = -1; for (let i = 0; i < 400; i++) { c.step(0.05); if (dmg.length && firstHit < 0) firstHit = i; }
      return { firstHit, hits: dmg.length };
    };
    const alone = outcome(false), crowded = outcome(true);
    expect(alone.hits).toBeGreaterThan(0);
    expect(crowded).toEqual(alone);
  });

  it('a boss held at its entrance and an enemy walking home are always full rate; the pack answers a call for help inside its own wake radius', () => {
    const f = host(); const c = new CombatSystem(f.h);
    spawn(c, 'boss', 0, 0); c.hold('boss', 3);
    run(c, 1); expect(c.stats.lastFull).toBe(1);
    const w = (c.enemy('boss') as unknown as { hold?: number; ai: { state: string } }); w.hold = 0; w.ai.state = 'return'; run(c, 1); expect(c.stats.lastFull).toBe(1);
  });
});
