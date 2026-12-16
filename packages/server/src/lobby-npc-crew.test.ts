import { describe, expect, it } from 'vitest';
import { NPC_CREW, PROTOCOL_VERSION } from '@ahoy/shared';
import { Game } from './game.js';

// Hiring NPC sailors works like ammo packs: Buy charges the gold at once, the next launch takes the hired sailors aboard for free.
describe('shipyard: buy_npc_crew', () => {
  function player(game: Game) {
    const conn = game.connect(() => {});
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Hiring' });
    const p = game.players.get(conn.playerId!)!;
    return { p, send: (m: unknown) => game.handle(conn, m) };
  }
  it('charges on Buy and launches without charging again', () => {
    const game = new Game({ log: () => {} }), c = player(game);
    c.p.profile.ownedShips.push('storm_brig'); c.p.profile.gold = 1000;
    c.send({ t: 'choose_faction', faction: 'saltborn' });
    c.send({ t: 'buy_npc_crew', count: 2 });
    expect(c.p.profile.gold).toBe(1000 - 2 * NPC_CREW.hireCost);
    expect(c.p.profile.npcRecruits).toBe(2);
    const gold = c.p.profile.gold;
    c.send({ t: 'launch', shipClass: 'storm_brig', npcCrew: 0 });
    expect(game.shipOf(c.p)!.npcCrew).toBe(2);
    expect(c.p.profile.gold).toBe(gold);
    expect(c.p.profile.npcRecruits).toBe(0);
  });
  it('refuses when the gold is short', () => {
    const game = new Game({ log: () => {} }), c = player(game);
    c.p.profile.gold = NPC_CREW.hireCost - 1;
    c.send({ t: 'buy_npc_crew', count: 1 });
    expect(c.p.profile.npcRecruits).toBe(0);
    expect(c.p.profile.gold).toBe(NPC_CREW.hireCost - 1);
  });
});
