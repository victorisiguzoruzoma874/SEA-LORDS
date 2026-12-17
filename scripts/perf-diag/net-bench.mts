// Diagnostic: network + server cost of snapshots, in-process (real Game, real broadcastSnapshots), no browser.
// ROOT=<tree> PLAYERS=n NPCS=n SECS=n node --import tsx scripts/perf-diag/net-bench.mts
// Reports per-player snapshot bytes/s (JSON as sent), the same deflated (what permessage-deflate would put on the wire), tick time, and time inside broadcastSnapshots.
import { deflateRawSync } from 'node:zlib';
const ROOT = process.env.ROOT!, P = Number(process.env.PLAYERS ?? 1), N = Number(process.env.NPCS ?? 0), SECS = Number(process.env.SECS ?? 20);
const { Game } = await import(`${ROOT}/packages/server/src/game.ts`);
const { PROTOCOL_VERSION, TICK_RATE, encode } = await import(`${ROOT}/packages/shared/src/index.ts`);
let now = 1_800_000_000_000, seed = 9;
const rng = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const game: any = new Game({ now: () => now, rng, log: () => {} });
const stats = { bytes: 0, deflated: 0, msgs: 0, snaps: 0, encodeMs: 0, deflMs: 0 };
const classes = ['coastal_cutter', 'storm_brig', 'iron_frigate', 'light_skiff', 'sovereign'];
for (let i = 0; i < P; i++) {
  const conn = game.connect((m: any) => {
    if (m.t !== 'snapshot' && m.t !== 'combat_enemies') return;
    const t0 = performance.now(); const s = encode(m); const t1 = performance.now();
    stats.bytes += s.length; stats.msgs++; if (m.t === 'snapshot') stats.snaps++; stats.encodeMs += t1 - t0;
    const d = deflateRawSync(s, { level: 3 }); stats.deflated += d.length; stats.deflMs += performance.now() - t1;
  }, () => {});
  game.handle(conn, { t: 'hello', v: PROTOCOL_VERSION, name: 'P' + i });
  game.handle(conn, { t: 'choose_faction', faction: 'tide_reavers' });
  game.handle(conn, { t: 'launch', shipClass: 'light_skiff' });
}
const w = game.world;
let k = 0; for (const s of [...w.ships.values()]) if (!s.isNpc) { s.x = (k % 5) * 40; s.z = Math.floor(k / 5) * 40; k++; }
for (const s of [...w.ships.values()]) if (s.isNpc) w.ships.delete(s.id);
for (let i = 0; i < N; i++) { const s = w.spawnNpc(now, classes[i % 5]); w.addShip(s); const a = (i / Math.max(1, N)) * 6.283; s.x = Math.sin(a) * (160 + (i % 4) * 90); s.z = Math.cos(a) * (160 + (i % 4) * 90); s.heading = a + 1.57; s.sail = 0; s.speed = 0; }
const T: number[] = [], B: number[] = [];
const bs = game.broadcastSnapshots.bind(game); game.broadcastSnapshots = (n: number) => { const t = performance.now(); bs(n); B.push(performance.now() - t); };
for (let i = 0; i < 40; i++) { now += 1000 / TICK_RATE; game.step(); }      // settle
Object.assign(stats, { bytes: 0, deflated: 0, msgs: 0, snaps: 0, encodeMs: 0, deflMs: 0 }); B.length = 0;
const steps = SECS * TICK_RATE; const t0 = performance.now();
for (let i = 0; i < steps; i++) { now += 1000 / TICK_RATE; const t = performance.now(); game.step(); T.push(performance.now() - t); }
const wall = performance.now() - t0, st = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return { mean: +(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length)).toFixed(2), p95: +s[Math.floor(s.length * .95)]!.toFixed(2), n: a.length }; };
console.log(JSON.stringify({ root: ROOT.split('/').pop(), players: P, npcShips: N, ships: w.ships.size, enemies: game.island.combat.enemyCount(),
  KBps_perPlayer: +(stats.bytes / SECS / P / 1024).toFixed(1), deflatedKBps_perPlayer: +(stats.deflated / SECS / P / 1024).toFixed(1), bytesPerSnapshot: Math.round(stats.bytes / Math.max(1, stats.snaps)),
  tick: st(T), broadcast: st(B), encodeMsPerTick: +(stats.encodeMs / steps).toFixed(3), deflateMsPerTick: +(stats.deflMs / steps).toFixed(3), wallSec: +(wall / 1000).toFixed(1) }));
process.exit(0);
