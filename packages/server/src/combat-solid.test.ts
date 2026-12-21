// Enemies are solid bodies: they do not stand inside each other, inside a player, or on ground they may not stand on; and walkers can see them as obstacles.
import { describe, expect, it } from 'vitest';
import { CombatSystem, type CombatHost, type CombatantView } from './combat.js';

function host(standable: (x: number, z: number) => boolean = () => true) {
  const players = new Map<string, CombatantView>();
  const h: CombatHost = {
    getCombatant: (id) => players.get(id) ?? null, combatants: () => [...players.values()],
    damagePlayer: () => {}, itemCount: () => 0, spendItem: () => false, unlockedTier: () => 1, equipped: () => undefined, setEquipped: () => {},
    occluded: () => false, standable,
  };
  return { h, add: (id: string, x: number, z: number) => players.set(id, { id, x, z, hp: 100, maxHp: 100, alive: true, ashore: true }) };
}
const spawn = (c: CombatSystem, id: string, x: number, z: number) => c.spawn({ id, archetype: 'wolf', x, z, heading: 0, respawnSec: 60 } as never);
const run = (c: CombatSystem, n: number) => { for (let i = 0; i < n; i++) c.step(0.05); };

describe('solid enemies', () => {
  it('two enemies spawned on top of each other are pushed apart', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 40);
    spawn(c, 'a', 0, 0); spawn(c, 'b', 0.05, 0);
    run(c, 40);
    const a = c.enemy('a')!.ai.pos, b = c.enemy('b')!.ai.pos;
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.6);
  });
  it('an enemy is not left standing inside the player', () => {
    const f = host(); const c = new CombatSystem(f.h); f.add('p', 0, 0);
    spawn(c, 'a', 0.1, 0.1); run(c, 40);
    const a = c.enemy('a')!.ai.pos;
    expect(Math.hypot(a.x, a.z)).toBeGreaterThan(0.5);
  });
  it('never pushes an enemy onto ground it cannot stand on', () => {
    const f = host((x) => x <= 0.2); const c = new CombatSystem(f.h); f.add('p', 0, 40);
    spawn(c, 'a', 0.1, 0); spawn(c, 'b', 0.1, 0.05); run(c, 40);
    for (const id of ['a', 'b']) expect(c.enemy(id)!.ai.pos.x).toBeLessThanOrEqual(0.2);
  });
  it('lists living enemies as round bodies near a point', () => {
    const f = host(); const c = new CombatSystem(f.h);
    spawn(c, 'a', 3, 3); spawn(c, 'far', 300, 0);
    const near = c.bodies(0, 0, 10);
    expect(near).toHaveLength(1);
    expect(near[0]!.r).toBeGreaterThan(0.3);
  });
});
