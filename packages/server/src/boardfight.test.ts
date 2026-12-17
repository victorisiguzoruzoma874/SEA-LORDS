// SHIP-TO-SHIP BOARDING FIGHT, driven through the real Game: the hull's boarding section, the glide alongside, the leap, 5..10 defenders in waves,
// the captain only after every defender is down, the prize paid exactly once; and the defeat branch (you fall -> your ship is overrun -> game over).
import { describe, expect, it } from 'vitest';
import { BOARD, PROTOCOL_VERSION, boardPartySize, boardingHull, emptyCargo, type GameEvent, type ServerMessage, type ShipClassId } from '@ahoy/shared';
import { Game } from './game.js';
import { fightDeckPos, fightOfPlayer, fightOfTarget, isFighting } from './world/boardfight.js';

function scenario(shipClass: ShipClassId = 'iron_frigate') {
  let now = 1_800_000_000_000;
  const game = new Game({ now: () => now, log: () => {} });
  const events: GameEvent[] = [];
  const messages: ServerMessage[] = [];
  const conn = game.connect(m => { messages.push(m); if (m.t === 'snapshot') events.push(...m.events); });
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Boarder' });
  game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
  game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
  const p = game.players.get(conn.playerId!)!;
  const home = game.world.ships.get(p.shipId!)!;
  const target = game.world.spawnNpc(now, shipClass);
  game.world.ships.clear(); game.world.addShip(home); game.world.addShip(target);
  game.world.merchants = []; game.world.wrecks = []; game.world.zones = [];
  home.x = 0; home.z = 0; home.heading = 0; target.x = 40; target.z = 0; target.heading = 0; target.sail = 0; target.speed = 0;
  if (target.npc) { target.npc.waypoint = { x: 40, z: 0 }; target.npc.targetId = null; }
  target.cargo = { ...emptyCargo(), fish: 6, treasure: 2 }; target.purse = 150;
  const tick = (seconds: number) => { for (let i = 0; i < Math.round(seconds / 0.05); i++) { now += 50; game.step(); } };
  /** Tick while keeping the player alive (an idle player is cut down within seconds, which is the point: tests that are not about losing top him up). */
  const tickSafe = (seconds: number) => { for (let i = 0; i < Math.round(seconds / 0.05); i++) { const f = fightOfPlayer(game.world, p.id) as unknown as { hp: number } | undefined; if (f) f.hp = BOARD.playerHp; now += 50; game.step(); } };
  /** One cannonball that takes the hull to (or past) the boarding section. */
  const shoot = (damage: number) => (game.world as unknown as { applyHit(s: unknown, pr: unknown, x: number, z: number, n: number): void })
    .applyHit(target, { id: 1, x: target.x, y: 1, z: target.z, vx: 0, vy: 0, vz: 0, ownerId: home.id, traveled: 0, maxRange: 100, damage, ownerFaction: home.faction, firedBy: p.id }, target.x, target.z, now);
  const ev = <K extends GameEvent['e']>(e: K) => events.filter((x): x is Extract<GameEvent, { e: K }> => x.e === e);
  const combat = game.island.combat;
  const prefix = `bf:${target.id}:`;
  const alive = () => combat.count(prefix).alive;
  /** Kill every defender now on the deck (and the captain, when he is out). */
  const killAll = () => { for (const [id] of (combat as unknown as { enemies: Map<string, unknown> }).enemies) if (id.startsWith(prefix)) combat.enemy(id)!.self.hp = 0; };
  const toFight = () => { shoot(target.hull); tick(60); };
  return { game, p, home, target, tick, tickSafe, shoot, ev, messages, combat, prefix, alive, killAll, toFight, now: () => now };
}

describe('the two-section hull', () => {
  it('never sinks an NPC ship: cannon fire holds it at the boarding section and starts the fight', () => {
    const { game, target, home, shoot, ev, p, tick } = scenario();
    const max = target.maxHull;
    shoot(max * 0.5); // half the hull: still the main section
    expect(target.hull).toBeCloseTo(max * 0.5, 3);
    expect(target.seizeLock).toBeFalsy();
    shoot(max); // far more than is left
    expect(target.hull).toBeCloseTo(boardingHull(max), 3);
    expect(target.sinking).toBeFalsy();
    expect(game.world.ships.has(target.id)).toBe(true);
    expect(target.seizeLock).toBe(target.id);
    expect(home.seizeLock).toBe(target.id);
    expect(isFighting(game.world, p.id)).toBe(true); // in the encounter from the first moment (still gliding alongside)
    expect(fightOfTarget(game.world, target.id)?.phase).toBe('approach');
    tick(0.3);
    expect(ev('boardfight_start')).toHaveLength(1);
  });

  it('a second hit never starts a second encounter (the ship is locked, nobody else can board)', () => {
    const { game, target, shoot, ev, tick } = scenario();
    shoot(target.hull);
    shoot(target.hull); shoot(target.hull);
    tick(0.3);
    expect(ev('boardfight_start')).toHaveLength(1);
    expect(game.world.ships.has(target.id)).toBe(true);
  });
});

describe('the full encounter: win', () => {
  it('approach -> leap -> waves -> captain -> victory -> prize, paid exactly once', () => {
    const s = scenario('iron_frigate');
    const { game, p, home, target, tickSafe: tick, alive, killAll, ev, prefix, combat } = s;
    const purse0 = home.purse, party = boardPartySize('iron_frigate');
    s.shoot(target.hull);
    // The glide: your ship ends up alongside, parallel, a rail's gap away (not the collision-circle gap).
    tick(40);
    expect(fightOfPlayer(game.world, p.id)?.phase).toBe('fight');
    expect(Math.hypot(home.x - target.x, home.z - target.z)).toBeLessThan(40);
    expect(home.heading).toBeCloseTo(target.heading, 3);
    const you = game.world.youState(p.id)!;
    expect(you.fight?.hp).toBe(BOARD.playerHp);
    expect(you.fight?.shipId).toBe(target.id);

    // Defenders come in waves, never more than maxAlive on the deck, and the captain has not appeared.
    let seen = 0, maxSeen = 0, boss = false;
    for (let round = 0; round < 40 && !boss; round++) {
      tick(2);
      maxSeen = Math.max(maxSeen, alive());
      if (combat.hpOf(`${prefix}boss`)) { boss = true; break; }
      // the boss can only exist once every regular defender is down
      seen += alive();
      killAll();
      tick(0.1);
    }
    expect(maxSeen).toBeLessThanOrEqual(BOARD.maxAlive);
    expect(boss).toBe(true);
    const total = game.world.publicView().ships.find(x => x.id === target.id)!.boardFight!.total;
    expect(total).toBe(party);
    // The captain is held (inert and unhittable) through his entrance, then fights.
    expect(fightOfPlayer(game.world, p.id)?.phase).toBe('boss_intro');
    tick(BOARD.introSec + 0.5);
    expect(fightOfPlayer(game.world, p.id)?.phase).toBe('boss');
    expect(combat.hpOf(`${prefix}boss`)!.maxHp).toBeGreaterThan(400);

    killAll();
    tick(BOARD.victorySec + BOARD.returnSec + 1);
    expect(ev('boardfight_done')).toHaveLength(1);
    expect(ev('boardfight_done')[0]).toMatchObject({ ok: true, lost: false, shipId: target.id });
    // The hold and the purse went into your ship exactly once; the prize hull is gone; locks are released; nothing is left on the deck.
    expect(game.world.ships.has(target.id)).toBe(false);
    expect(home.seizeLock).toBeFalsy();
    expect(home.purse).toBe(purse0 + 150);
    expect(isFighting(game.world, p.id)).toBe(false);
    expect(combat.count(prefix)).toEqual({ alive: 0, dead: 0 });
    tick(20);
    expect(home.purse).toBe(purse0 + 150);
    expect(combat.count(prefix)).toEqual({ alive: 0, dead: 0 });
    void seen;
  });

  it('the captain is never spawned while a regular defender is alive', () => {
    const s = scenario('storm_brig');
    s.shoot(s.target.hull); s.tickSafe(40);
    for (let i = 0; i < 12; i++) { s.tickSafe(1); if (s.alive() > 0) expect(s.combat.hpOf(`${s.prefix}boss`)).toBeNull(); }
  });
});

describe('the encounter: losing', () => {
  it('you fall -> the survivors cross to your ship -> your guards fall -> game over (captured), your ship is gone, the prize ship is released', () => {
    const s = scenario('iron_frigate');
    const { game, p, home, target, tick, ev, messages, prefix, combat } = s;
    s.shoot(target.hull); s.tickSafe(40);
    s.tickSafe(3);
    const f = fightOfPlayer(game.world, p.id) as unknown as { hp: number };
    f.hp = 0;     // the pirates cut you down
    tick(0.2);
    expect(fightOfTarget(game.world, target.id)?.phase).toBe('down');
    tick(BOARD.downSec + 0.2); expect(fightOfTarget(game.world, target.id)?.phase).toBe('raid');
    // Nothing on the enemy deck can hurt or spawn any more once you are down.
    expect(combat.count(prefix)).toEqual({ alive: 0, dead: 0 });
    tick(BOARD.raidSec + 0.2); expect(fightOfTarget(game.world, target.id)?.phase).toBe('slaughter');
    tick(BOARD.slaughterSec + 0.5);
    // (the player has already left the world by the time a snapshot could carry boardfight_done: his voyage_end is the message he gets)
    const end = [...messages].reverse().find(m => m.t === 'voyage_end') as Extract<ServerMessage, { t: 'voyage_end' }> | undefined;
    expect(end?.result.outcome).toBe('captured');
    expect(game.world.ships.has(home.id)).toBe(false);
    expect(game.world.ships.has(target.id)).toBe(true);
    expect(target.seizeLock).toBeFalsy();
    expect(isFighting(game.world, p.id)).toBe(false);
    expect(messages.some(m => m.t === 'lobby')).toBe(true);
    tick(10);
    expect(combat.count(prefix)).toEqual({ alive: 0, dead: 0 });
  });
});

describe('walking the enemy deck', () => {
  it('validates deck_pos against the enemy ship: in-bounds, walking speed only', () => {
    const s = scenario('storm_brig');
    s.shoot(s.target.hull); s.tickSafe(40);
    const f = fightOfPlayer(s.game.world, s.p.id)!;
    s.tickSafe(0.5);
    const x0 = f.pos.x, z0 = f.pos.z;
    expect(fightDeckPos(s.game.world, s.p.id, x0 + 0.3, z0, 0)).toBe('ok');
    expect(fightDeckPos(s.game.world, s.p.id, 500, 500, 0)).toBe('rejected');
    expect(fightDeckPos(s.game.world, s.p.id, x0 + 30, z0, 0)).toBe('rejected');
    expect(fightOfPlayer(s.game.world, s.p.id)!.corr).toBeGreaterThan(0);
  });
});

describe('safety', () => {
  it('a hull lost mid-fight calls the encounter off: both ships are released and nobody is stuck', () => {
    const s = scenario('storm_brig');
    s.shoot(s.target.hull); s.tickSafe(40);
    s.game.world.ships.delete(s.target.id);
    s.tickSafe(1);
    expect(s.home.seizeLock).toBeFalsy();
    expect(isFighting(s.game.world, s.p.id)).toBe(false);
    expect(s.ev('boardfight_done').at(-1)).toMatchObject({ ok: false, lost: false });
  });

  it('a fight that drags on past its limit is called off', () => {
    const s = scenario('storm_brig');
    s.shoot(s.target.hull); s.tickSafe(40);
    (fightOfTarget(s.game.world, s.target.id) as unknown as { startedAt: number }).startedAt -= (BOARD.maxFightSec + 5) * 1000;
    s.tickSafe(0.2);
    expect(isFighting(s.game.world, s.p.id)).toBe(false);
    expect(s.home.seizeLock).toBeFalsy();
  });
});
