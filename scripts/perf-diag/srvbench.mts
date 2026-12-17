// Server-only tick benchmark: the real Game, no players, no browser. Reports ms per tick (budget 50 ms at 20 Hz).
const ROOT = process.env.ROOT!; process.env.PORT = process.env.PORT ?? '8799';
const { game } = await import(`${ROOT}/packages/server/src/index.ts`);
const w = game.world as any, T: Record<string, number[]> = { step: [], world: [], island: [] };
const time = (o: any, k: string, a: number[]) => { const f = o[k].bind(o); o[k] = (...x: any[]) => { const t = performance.now(); const r = f(...x); a.push(performance.now() - t); return r; }; };
time(game, 'step', T.step); time(w, 'step', T.world); time(game.island, 'step', T.island);
await new Promise(r => setTimeout(r, Number(process.env.SECS ?? 40) * 1000));
const st = (a: number[]) => { const s = [...a].sort((x, y) => x - y); const q = (p: number) => +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(2); return { n: s.length, mean: +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(2), p50: q(.5), p95: q(.95), p99: q(.99), max: +Math.max(...a).toFixed(2) }; };
const c = (game.island as any).combat?.enemies;
console.log(JSON.stringify({ root: ROOT.split('/').pop(), enemies: c?.size ?? null, ships: w.ships.size, step: st(T.step), world: st(T.world), island: st(T.island) }));
process.exit(0);
