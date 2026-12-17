// Diagnostic: cost and exactness of the per-frame wave-height cache (client world/waves.ts). Not part of the game.
// Replays the sampling a busy frame does (ships: centre/bow/stern/port/starboard; swimmers twice at one point; camera floor; props) over many frames, counting
// waveHeight calls, surfaceAt evaluations and Math.sin/cos calls, and checks every cached result is bit-identical to the uncached computation.
// Run: npx tsx scripts/perf-diag/wave-bench.mts
import * as waves from '../../packages/client/src/world/waves';

const { waveHeight, waveHeightUncached, waveStats, setWaveCenter, setWaveScale } = waves as unknown as {
  waveHeight(x: number, z: number, t: number): number; waveHeightUncached?(x: number, z: number, t: number): number;
  waveStats?: { calls: number; hits: number }; setWaveCenter(x: number, z: number): void; setWaveScale(s: number): void;
};
const ref = waveHeightUncached ?? waveHeight;
const sin = Math.sin, cos = Math.cos; let nSin = 0, nCos = 0;
Math.sin = (x: number) => (nSin++, sin(x)); Math.cos = (x: number) => (nCos++, cos(x));

interface Ship { x: number; z: number; h: number; len: number; beam: number }
const ships: Ship[] = Array.from({ length: 11 }, (_, i) => ({ x: -1500 + i * 83, z: -1500 - i * 41, h: i * 0.7, len: 40 + (i % 5) * 14, beam: 9 + (i % 5) * 2 }));
const swimmers = Array.from({ length: 6 }, (_, i) => ({ x: -1480 + i * 7, z: -1490 + i * 3 }));
const props = Array.from({ length: 24 }, (_, i) => ({ x: -1580 + i * 31, z: -1550 + (i % 7) * 19 }));

function frame(f: (x: number, z: number, t: number) => number, t: number, out: number[]): void {
  for (const s of ships) {
    const fx = Math.sin(s.h), fz = Math.cos(s.h), half = s.len * 0.42, side = s.beam * 0.5;
    out.push(f(s.x, s.z, t), f(s.x + fx * half, s.z + fz * half, t), f(s.x - fx * half, s.z - fz * half, t), f(s.x + fz * side, s.z - fx * side, t), f(s.x - fz * side, s.z + fx * side, t));
  }
  for (const w of swimmers) { out.push(f(w.x, w.z, t)); out.push(f(w.x, w.z, t)); }   // swimmers.ts:350 and :371 sample the same point
  out.push(f(ships[0]!.x, ships[0]!.z, t));                                                // camera floor over the own ship (camera.ts:345/350)
  for (const p of props) out.push(f(p.x, p.z, t));
}

const FRAMES = 600;
function run(f: (x: number, z: number, t: number) => number): { out: number[]; ms: number; calls: number; sin: number; cos: number } {
  setWaveScale(1); setWaveCenter(-1500, -1500);
  const out: number[] = []; nSin = nCos = 0; const t0 = performance.now(); let calls = 0;
  for (let k = 0; k < FRAMES; k++) { const before = out.length; frame(f, 10 + k / 60, out); calls += out.length - before; }
  return { out, ms: performance.now() - t0, calls, sin: nSin, cos: nCos };
}
run(ref); run(waveHeight);                       // warm up
const a = run(ref), b = run(waveHeight);
let diff = 0; for (let i = 0; i < a.out.length; i++) if (!Object.is(a.out[i], b.out[i])) diff++;
console.log(`frames ${FRAMES}, waveHeight calls/frame ${a.calls / FRAMES}`);
console.log(`uncached: ${(a.ms / FRAMES).toFixed(4)} ms/frame, sin+cos ${((a.sin + a.cos) / FRAMES).toFixed(0)}/frame`);
console.log(`cached  : ${(b.ms / FRAMES).toFixed(4)} ms/frame, sin+cos ${((b.sin + b.cos) / FRAMES).toFixed(0)}/frame`);
if (waveStats) console.log(`cache stats since start: calls ${waveStats.calls}, hits ${waveStats.hits}`);
console.log(`results differing bit-for-bit: ${diff} of ${a.out.length}`);
// Stale-value guard: the same point at the next frame time, then after the centre / the scale changed, must each equal a fresh computation.
const P: [number, number] = [-1300, -1400], ok: boolean[] = [];
const check = (t: number): void => { ok.push(waveHeight(P[0], P[1], t) === ref(P[0], P[1], t)); };
setWaveScale(1); setWaveCenter(-1500, -1500);
const v0 = waveHeight(P[0], P[1], 5); check(5); const v1 = waveHeight(P[0], P[1], 5.0167); check(5.0167);
setWaveScale(0.5); check(5.0167);                  // same point and time, different weather
setWaveCenter(-900, -1400); check(5.0167);              // same point and time, different fade centre
console.log('stale guards (all must be true):', ok.every(Boolean), `[${ok.join(',')}]`, '| next frame differs:', v0 !== v1);
