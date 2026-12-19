// Voyage loop on the REAL Game (same harness as islands-mod/runtime-game.test.ts): champions, gear that opens places,
// fishing and home ports.
import { describe, expect, it } from 'vitest';
import { GATES, PROTOCOL_VERSION, TICK_RATE, VOYAGE, VOYAGE_CHAIN, VOYAGE_GATE, VOYAGE_ITEM, championSpot, gatePos, fishingSpots, landingOf, VOYAGE_BAIT, VOYAGE_ROD, MERCHANT_SELL_MULT, bindPoints, bindOf, clearOfIslands, BOARDING, islandById, islandNear, seabedDepth, DIVE, stormWall } from '@ahoy/shared';
import { Game } from './game.js';
import { SHIP_CLASSES } from '@ahoy/shared';
import { LandStore } from './land-store.js';

function setup() {
  let now = 1_800_000_000_000, seed = 9;
  const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const game = new Game({ now: () => now, rng, log: () => {} });
  const steps = (sec: number) => { for (let i = 0; i < sec * TICK_RATE; i++) { now += 1000 / TICK_RATE; game.step(); } };
  const jump = (ms: number) => { now += ms; };
  const msgs: any[] = [];
  const conn = game.connect(m => msgs.push(m), () => {});
  const send = (m: unknown) => game.handle(conn, m);
  send({ t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
  send({ t: 'choose_faction', faction: 'tide_reavers' });
  const pid = msgs.find(m => m.t === 'welcome').playerId;
  send({ t: 'launch', shipClass: 'light_skiff' });
  const place = (x: number, z: number) => {
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    ship.x = x; ship.z = z; ship.speed = 0;
    send({ t: 'jump_overboard' });
    const sw = game.world.swimmers.get(pid)!;
    sw.state.x = x; sw.state.z = z; sw.ashore = true;
  };
  const last = (t: string) => [...msgs].reverse().find(m => m.t === t);
  /** Defeat a champion the way combat does: hp to 0 with this player as last attacker. */
  const slay = (champ: string) => {
    const e = (game.island.combat.enemy(`${champ}:0`) as any);
    expect(e, `champion ${champ} spawned`).toBeTruthy();
    e.lastAttacker = pid; e.self.hp = 0;
    steps(0.2);
  };
  return { game, steps, send, pid, msgs, place, last, slay, jump };
}

describe('voyage loop on the real Game', () => {
  it('spawns one named champion per faction step, on the right island, with the tuned hp', () => {
    const t = setup();
    for (const s of VOYAGE_CHAIN) {
      const e = t.game.island.combat.enemy(`${s.champion.id}:0`) as any;
      expect(e.def.id).toBe('elite');
      expect(e.def.hp).toBe(VOYAGE.steps[s.faction].hp);
      const p = championSpot(s);
      expect(e.ai.pos.x).toBeCloseTo(p.x, 3);
      expect(e.spawn.respawnSec).toBe(VOYAGE.champion.respawnSec);
    }
  });
});

describe('gear that opens places (real Game)', () => {
  const sleepers = islandById('sleepers_isle')!;

  it('tide charm: no dive at Sleeper\'s Isle without it (with a reason), allowed with it', () => {
    const t = setup();
    // a diveable spot (deep enough) that is still inside the gate's reach of the isle
    let water = { x: 0, z: 0 };
    for (let r = sleepers.radius; r < sleepers.radius * 2.5; r += 2) {
      const x = sleepers.x + r, z = sleepers.z;
      if (islandNear(x, z, 2.5)?.id === 'sleepers_isle' && seabedDepth(x, z) >= DIVE.minWater + 0.5) { water = { x, z }; break; }
    }
    expect(water.x).not.toBe(0);
    const swimAt = (x: number, z: number) => {
      t.place(x, z);
      const sw = t.game.world.swimmers.get(t.pid)!; sw.ashore = false; sw.state.phase = 'swimming'; sw.breath = 30;
      return sw;
    };
    let sw = swimAt(water.x, water.z);
    t.msgs.length = 0;
    t.send({ t: 'dive', on: true });
    expect(sw.wantDive).toBeFalsy();
    expect(JSON.stringify(t.msgs)).toMatch(/Tide Reaver/);
    t.game.land.grant(t.pid, 'test:charm', { items: [{ item: VOYAGE_ITEM.gearTide, qty: 1 }] });
    t.send({ t: 'dive', on: true });
    expect(sw.wantDive).toBe(true);
  });

  it.skipIf(!VOYAGE.stormWall.enabled)('storm wall: a ship without the sail is stopped at the rim and told why; with the sail it sails in', () => {
    const t = setup();
    const w = stormWall();
    const ship = [...t.game.world.ships.values()].find(s => s.captainId === t.pid)!;
    ship.x = w.x + w.radius * 0.6; ship.z = w.z; ship.speed = 8;
    t.msgs.length = 0;
    t.steps(0.2);
    expect(Math.hypot(ship.x - w.x, ship.z - w.z)).toBeGreaterThan(w.radius);
    expect(ship.speed).toBeLessThan(8);
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    expect(t.last('quest_result').message).toMatch(/Stormcaller/);
    // notices are throttled
    const n = t.msgs.filter(m => m.t === 'quest_result').length;
    ship.x = w.x + w.radius * 0.6; t.steps(0.2);
    expect(t.msgs.filter(m => m.t === 'quest_result').length).toBe(n);
    // with the sail aboard the wall lets the ship through
    t.game.land.grant(t.pid, 'test:sail', { items: [{ item: VOYAGE_ITEM.gearStorm, qty: 1 }] });
    ship.x = w.x + w.radius * 0.6; ship.z = w.z; ship.speed = 0;
    t.steps(0.5);
    expect(Math.hypot(ship.x - w.x, ship.z - w.z)).toBeLessThan(w.radius);
  });

  it('gates: no gear -> hint, right gear -> opens once and the cache is paid once per player', () => {
    const t = setup();
    for (const [id, item, flag] of [[VOYAGE_GATE.saltCave, VOYAGE_ITEM.gearSalt, 'flag_salt_cave_open'], [VOYAGE_GATE.rumourBarrier, VOYAGE_ITEM.gearEmber, 'flag_rumour_barrier_broken']] as const) {
      const g = GATES.find(x => x.id === id)!, p = gatePos(g)!;
      t.place(p.x, p.z);
      t.send({ t: 'isl_gate', gateId: id });
      expect(t.last('isl_gate')).toMatchObject({ ok: false, reason: g.hint });
      expect(t.game.land.hasWorldFlag(flag)).toBe(false);
      t.game.land.grant(t.pid, `test:${item}`, { items: [{ item, qty: 1 }] });
      const gold0 = t.game.store.get(t.pid)!.gold;
      t.send({ t: 'isl_gate', gateId: id });
      expect(t.last('isl_gate')).toMatchObject({ ok: true, opened: true });
      expect(t.game.land.hasWorldFlag(flag)).toBe(true);
      expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + g.reward!.gold!);
      t.send({ t: 'isl_gate', gateId: id });
      expect(t.last('isl_gate')).toMatchObject({ ok: true, opened: false });
      expect(t.game.store.get(t.pid)!.gold).toBe(gold0 + g.reward!.gold!);     // not paid twice
    }
  });
});

describe('fishing economy (real Game)', () => {
  const F = VOYAGE.fishing;
  const landing = () => landingOf('saltborn_cay')!.merchant;
  const spot = () => fishingSpots().find(s => s.islandId === 'saltborn_cay')!;
  it('buy rod + bait from the landing trader, cast, sell the catch back, and it all persists', () => {
    const t = setup();
    t.game.store.get(t.pid)!.gold = 500;
    let gold = t.game.store.get(t.pid)!.gold;
    // not holding a rod yet: refused with a reason
    const sp = spot();
    t.place(sp.x, sp.z);
    t.msgs.length = 0;
    t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/fishing rod/);
    // buy the tackle at the landing
    const m = landing(); t.place(m.x, m.z);
    t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: VOYAGE_ROD, qty: 1 });
    expect(t.last('isl_tx')).toMatchObject({ ok: true });
    t.send({ t: 'isl_buy', merchantId: 'merch_saltborn', item: VOYAGE_BAIT, qty: 20 });
    expect(t.last('isl_tx')).toMatchObject({ ok: true });
    expect(t.game.store.get(t.pid)!.gold).toBe(gold - F.rodPrice - 20 * F.baitPrice);
    expect(t.game.land.itemCount(t.pid, VOYAGE_ROD)).toBe(1);
    // too far from any spot
    t.place(0, 0);
    t.msgs.length = 0; t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/no fishing spot/);
    // fish until the bait runs out; every cast costs one bait, the cooldown is honoured
    t.place(sp.x, sp.z);
    let caught = 0, casts = 0;
    for (let i = 0; i < 20; i++) {
      t.send({ t: 'isl_fish', spot: sp.id }); casts++;
      t.send({ t: 'isl_fish', spot: sp.id });                       // immediate recast: refused by the cooldown
      t.steps(F.castCooldownSec + 0.1);
    }
    for (const f of F.fish) caught += t.game.land.itemCount(t.pid, f.id);
    expect(t.game.land.itemCount(t.pid, VOYAGE_BAIT)).toBe(0);
    expect(casts).toBe(20);
    expect(caught).toBeGreaterThan(5);                               // 20 casts at ~75% bite
    expect(caught).toBeLessThanOrEqual(20);
    t.msgs.length = 0; t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/bait/);
    // sell everything to the trader
    t.place(m.x, m.z);
    gold = t.game.store.get(t.pid)!.gold;
    let expected = 0;
    for (const f of F.fish) {
      const n = t.game.land.itemCount(t.pid, f.id);
      if (!n) continue;
      expected += n * Math.floor(f.sell * MERCHANT_SELL_MULT);
      t.send({ t: 'isl_sell', merchantId: 'merch_saltborn', item: f.id, qty: n });
      expect(t.last('isl_tx')).toMatchObject({ ok: true });
    }
    expect(t.game.store.get(t.pid)!.gold).toBe(gold + expected);
    for (const f of F.fish) expect(t.game.land.itemCount(t.pid, f.id)).toBe(0);
    // rod survives a reload
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    expect(reloaded.progress(t.pid).items[VOYAGE_ROD]).toBe(1);
  });
  it('a miss still spends the bait and tells the player', () => {
    const t = setup();
    const sp = spot(); t.place(sp.x, sp.z);
    t.game.land.grant(t.pid, 'test:rod', { items: [{ item: VOYAGE_ROD, qty: 1 }, { item: VOYAGE_BAIT, qty: 1 }] });
    (t.game.island as any).lootRng = () => 0.9999;                  // force "no bite"
    t.msgs.length = 0; t.send({ t: 'isl_fish', spot: sp.id });
    expect(t.last('quest_result').message).toMatch(/Nothing bites/);
    expect(t.game.land.itemCount(t.pid, VOYAGE_BAIT)).toBe(0);
    expect(t.last('quest_state').progress.items[VOYAGE_BAIT]).toBeUndefined();   // client is told the bait is gone
  });
});

describe('home port / bind point (real Game)', () => {
  const [a, b] = bindPoints().filter(p => p.islandId !== 'sleepers_isle');
  const kill = (t: ReturnType<typeof setup>) => { const sw = t.game.world.swimmers.get(t.pid)!; sw.pendingDamage = 9999; t.steps(0.2); return sw; };

  it('set at the landing fire: refused from afar, accepted in reach, replaced by a later choice, and saved', () => {
    const t = setup();
    t.place(0, 0);
    t.msgs.length = 0; t.send({ t: 'isl_bind', point: a!.id });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    t.place(a!.x, a!.z);
    t.send({ t: 'isl_bind', point: a!.id });
    expect(t.last('quest_result')).toMatchObject({ ok: true, message: expect.stringContaining(a!.name) });
    expect(bindOf(t.game.land.progress(t.pid).flags)).toBe(a!.id);
    expect(bindOf(t.last('quest_state').progress.flags)).toBe(a!.id);       // the client is told
    t.place(b!.x, b!.z);
    t.send({ t: 'isl_bind', point: b!.id });
    expect(bindOf(t.game.land.progress(t.pid).flags)).toBe(b!.id);
    t.send({ t: 'isl_bind', point: 'bind_nowhere' });
    expect(t.last('quest_result')).toMatchObject({ ok: false });
    const reloaded = new LandStore();
    reloaded.restore(JSON.parse(JSON.stringify(t.game.land.snapshot())));
    expect(bindOf(reloaded.progress(t.pid).flags)).toBe(b!.id);
  });

  it('dying ashore on the bound island wakes you at its landing fire, on foot, at full health', () => {
    const t = setup();
    t.place(a!.x, a!.z); t.send({ t: 'isl_bind', point: a!.id });
    t.place(a!.x + 6, a!.z + 6);
    const sw = kill(t);
    expect(sw.state.phase).toBe('dead');
    t.steps(6);                                                            // respawn timer
    const after = t.game.world.swimmers.get(t.pid)!;
    expect(after).toBeTruthy();                                            // still ashore, not sent back aboard
    expect(after.state.phase).toBe('swimming');
    expect(after.ashore).toBe(true);
    expect(after.state.hp).toBe(BOARDING.maxHp);
    expect(Math.hypot(after.state.x - a!.x, after.state.z - a!.z)).toBeLessThan(1);
  });

  it('dying ashore on a different island (or with no home port) goes back aboard exactly as before', () => {
    const t = setup();
    t.place(a!.x, a!.z); t.send({ t: 'isl_bind', point: a!.id });
    t.place(b!.x, b!.z);
    kill(t); t.steps(6);
    expect(t.game.world.swimmers.get(t.pid)).toBeUndefined();
    const u = setup();                                                     // never bound
    u.place(a!.x, a!.z);
    kill(u); u.steps(6);
    expect(u.game.world.swimmers.get(u.pid)).toBeUndefined();
  });

  it('a bound player launches in open sea off the home port island; an unbound one at their faction harbor', () => {
    const now = 1_800_000_000_000;
    const game = new Game({ now: () => now, rng: () => 0.5, log: () => {} });
    const msgs: any[] = [];
    const conn = game.connect(m => msgs.push(m), () => {});
    game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'Skipper' });
    game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
    const pid = msgs.find(m => m.t === 'welcome').playerId;
    game.land.progress(pid).flags.push(`bind:${a!.id}`);
    game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
    const ship = [...game.world.ships.values()].find(s => s.captainId === pid)!;
    expect(ship.x).toBeCloseTo(a!.seaX, 3);
    expect(ship.z).toBeCloseTo(a!.seaZ, 3);
    expect(clearOfIslands(ship.x, ship.z, 40)).toBe(true);
  });
});
