// Diagnostic fixture: the real game server, with scenario control from a JSON file. Not part of the repo.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const ROOT = process.env.ROOT!, PORT = process.env.PORT!, SCN = process.env.SCN_FILE!, OUT = process.env.TICK_OUT!;
process.env.PORT = PORT;
const { game } = await import(`${ROOT}/packages/server/src/index.ts`);
let bf: any = null; try { bf = await import(`${ROOT}/packages/server/src/world/boardfight.ts`); } catch { /* old tree */ }
const w = game.world as any;
// Time every server tick and its two halves.
const T = { step: [] as number[], world: [] as number[], island: [] as number[] };
const time = (o: any, k: string, arr: number[]) => { const f = o[k].bind(o); o[k] = (...a: any[]) => { const t = performance.now(); const r = f(...a); arr.push(performance.now() - t); return r; }; };
time(game, 'step', T.step); time(w, 'step', T.world); time(game.island, 'step', T.island);
let applied = -1, tid = '', nHome = '';
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
setInterval(() => {
  const home = [...w.ships.values()].find((s: any) => !s.isNpc && s.crew.length);
  if (!home) return;
  for (const pl of game.players.values()) pl.profile.tutorialDone = true;
  home.hull = home.maxHull; home.holes = []; home.ammo = home.maxAmmo;
  const scn = existsSync(SCN) ? JSON.parse(readFileSync(SCN, 'utf8')) : null;
  if (!scn) return;
  if (scn.rev !== applied) {
    applied = scn.rev;
    for (const k of Object.keys(T) as (keyof typeof T)[]) T[k].length = 0;
    for (const s of [...w.ships.values()]) if (s.isNpc) w.ships.delete(s.id);
    home.x = 0; home.z = 0; home.heading = 0; home.speed = 0; home.sail = scn.sail ?? 0;
    for (const n of scn.npcs ?? []) {
      const s = w.spawnNpc(Date.now(), n.cls); w.addShip(s);
      const a = n.ang * Math.PI / 180; s.x = Math.sin(a) * n.dist; s.z = Math.cos(a) * n.dist; s.heading = a + Math.PI / 2; s.sail = 0; s.speed = 0;
      if (n.hullFrac) s.hull = s.maxHull * n.hullFrac;
      if (scn.bf && bf) { tid = s.id; nHome = home.id; setTimeout(() => console.log('BF', bf.tryStartBoardFight(w, s, home.id, home.crew[0]?.playerId ?? null)), scn.bfDelay ?? 3000); }
    }
  }
  if (scn.keepAlive && bf) { const g = [...w.ships.values()].map((s: any) => bf.fightOfTarget(w, s.id)).find(Boolean) as any; if (g) { g.hp = 100; if (scn.killAfter && (g.phase === 'fight' || g.phase === 'boss') && (w.lastNow - g.phaseAt) / 1000 > scn.killAfter) { const pre = `bf:${g.targetShipId}:`, c = (game.island as any).combat.enemies; for (const [id, e] of c) if (id.startsWith(pre)) e.self.hp = 0; } } }
  writeFileSync(OUT, JSON.stringify({ rev: applied, ships: w.ships.size, players: game.players.size, n: T.step.length, step: { mean: T.step.reduce((a, b) => a + b, 0) / Math.max(1, T.step.length), p50: pct(T.step, .5), p95: pct(T.step, .95), p99: pct(T.step, .99), max: Math.max(0, ...T.step) }, world: { mean: T.world.reduce((a, b) => a + b, 0) / Math.max(1, T.world.length), p95: pct(T.world, .95), max: Math.max(0, ...T.world) }, island: { mean: T.island.reduce((a, b) => a + b, 0) / Math.max(1, T.island.length), p95: pct(T.island, .95), max: Math.max(0, ...T.island) } }));
}, 250);
