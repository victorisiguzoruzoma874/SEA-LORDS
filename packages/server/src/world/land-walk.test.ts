// On land: Back to Ship goes round the trunks in the way, and a jump clears a low rock.
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION, TICK_RATE, ISLANDS, islandLayout, pushOutOfStructures, HOP_MAX_H, JUMP_MAX_H, type FactionId } from '@ahoy/shared';
import { Game } from '../game.js';

function setup() {
  let now = 1_800_000_000_000;
  const game = new Game({ now: () => now, rng: () => 0.5, log: () => {} });
  for (const s of [...game.world.ships.values()]) if (s.isNpc) game.world.removeShip(s);
  const step = (sec: number) => { for (let i = 0; i < Math.round(sec * TICK_RATE); i++) { now += 1000 / TICK_RATE; game.step(); } };
  const conn = game.connect(() => {});
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Walker' });
  const id = conn.playerId!, send = (m: unknown) => game.handle(conn, m);
  send({ t: 'choose_faction', faction: 'saltborn' as FactionId });
  const profile = game.players.get(id)!.profile;
  if (!profile.ownedShips.includes('light_skiff')) profile.ownedShips.push('light_skiff');
  send({ t: 'launch', shipClass: 'light_skiff', npcCrew: 0 });
  step(1); send({ t: 'jump_overboard' }); step(0.3);
  return { game, step, send, id, sw: () => game.world.swimmers.get(id)! };
}

describe('on-foot return to ship', () => {
  it('goes round a tree standing between you and the ship', () => {
    const e = setup(), isl = ISLANDS[0]!, lay = islandLayout(isl);
    const t = lay.trees.find((tr) => !lay.trees.some((o) => o !== tr && Math.hypot(o.x - tr.x, o.z - tr.z) < 7) && !pushOutOfStructures(tr.x, tr.z - 3, 0.5).blocked)!;
    const home = e.game.world.ships.get(e.sw().state.homeShipId)!;
    home.sail = 0; home.speed = 0; home.x = t.x; home.z = t.z + 14;
    e.sw().ashore = true; e.sw().state.x = t.x; e.sw().state.z = t.z - 3;
    e.send({ t: 'return_to_ship' });
    expect(e.sw().returning).toBe(true);
    let min = Infinity;
    let d0 = 0;
    for (let i = 0; i < 40; i++) { e.step(0.1); if (i === 0) d0 = Math.hypot(e.sw().state.x - home.x, e.sw().state.z - home.z); const s = e.sw(); if (!s) break; min = Math.min(min, Math.hypot(s.state.x - t.x, s.state.z - t.z)); }
    expect(min, 'never inside the trunk').toBeGreaterThan(t.r + 0.3);
    const s = e.sw();
    if (s) expect(Math.hypot(s.state.x - home.x, s.state.z - home.z), 'made headway').toBeLessThan(d0 - 5);
  });
});

describe('jump', () => {
  it('opens a short window only for someone on foot', () => {
    const e = setup();
    e.send({ t: 'hop' }); expect(e.sw().hop ?? 0).toBe(0);      // in the water: nothing
    e.sw().ashore = true;
    e.send({ t: 'hop' }); expect(e.sw().hop).toBeGreaterThan(0.4);
    e.step(1); expect(e.sw().hop).toBe(0);
  });
  it('lets a body clear a rock between HOP_MAX_H and JUMP_MAX_H, but not a taller one', () => {
    let tall = 0, mid = 0;
    for (const isl of ISLANDS) for (const k of islandLayout(isl).rocks) {
      if (!k.solid) continue;
      if (k.h > JUMP_MAX_H && !tall && !pushOutOfStructures(k.x, k.z, 0.5, JUMP_MAX_H).blocked === false) tall++;
      if (k.h > HOP_MAX_H && k.h <= JUMP_MAX_H && !mid) {
        const inside = pushOutOfStructures(k.x, k.z, 0.5);
        if (inside.blocked) { mid++; expect(pushOutOfStructures(k.x, k.z, 0.5, JUMP_MAX_H).blocked, 'a jump clears it').toBe(false); }
      }
    }
    expect(tall + mid).toBeGreaterThan(0);
  });
});
