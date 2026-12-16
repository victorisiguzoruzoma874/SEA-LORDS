// Procedural sword sounds (no assets, like pit-audio.ts): a rising airy "shhk" for every swing and a short metallic thud for every blow that lands.
// It owns a small AudioContext of its own, created only after the player has interacted with the page, and it honours the Settings mute / volume
// (localStorage 'ahoy.settings'). With no AudioContext (tests, old browsers) every call is a no-op.

export interface SlashAudio {
  /** A blade cutting the air. `weight` 0..1: a light flick to the heavy finisher. `level` 0..1: distance falloff (other players' swings are quieter). */
  swish(weight?: number, level?: number): void;
  /** A blade biting into a body. */
  impact(strength?: number, level?: number): void;
  dispose(): void;
}

function userVolume(): number {
  try {
    const s = JSON.parse(localStorage.getItem('ahoy.settings') ?? '{}') as { muted?: boolean; volume?: number };
    if (s.muted) return 0;
    return typeof s.volume === 'number' ? Math.max(0, Math.min(1, s.volume)) : 0.8;
  } catch { return 0.8; }
}

export function createSlashAudio(): SlashAudio {
  let ctx: AudioContext | null = null, master: GainNode | null = null, noise: AudioBuffer | null = null;
  let disposed = false, lastSwish = -1, lastHit = -1;
  const ready = (): boolean => {
    if (disposed || typeof AudioContext === 'undefined' || (typeof document !== 'undefined' && document.hidden)) return false;
    if (!ctx) {
      const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
      if (active === false) return false;
      try { ctx = new AudioContext(); } catch { return false; }
      master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0); let s = 11;
      for (let i = 0; i < d.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = (s / 4294967296) * 2 - 1; }
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx.state === 'running';
  };
  /** Filtered noise with a gain envelope; the filter sweeps from `f0` to `f1` (the whoosh of a blade). */
  const noiseBurst = (type: BiquadFilterType, f0: number, f1: number, q: number, dur: number, peak: number, attack: number): void => {
    if (!ctx || !master || !noise) return;
    const t = ctx.currentTime, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; src.playbackRate.value = 0.9 + Math.random() * 0.25;
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(master); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
  };
  const tone = (from: number, to: number, dur: number, peak: number, type: OscillatorType): void => {
    if (!ctx || !master) return;
    const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
    o.onended = () => { o.disconnect(); g.disconnect(); };
  };
  return {
    swish(weight = 0.5, level = 1) {
      const v = userVolume() * level; if (v <= 0.01 || !ready() || !ctx) return;
      if (ctx.currentTime - lastSwish < 0.07) return; lastSwish = ctx.currentTime;
      const w = Math.max(0, Math.min(1, weight)), dur = 0.2 + 0.14 * w;
      noiseBurst('bandpass', 1500 + 500 * (1 - w), 5200 - 1200 * w, 1.4, dur, (0.28 + 0.2 * w) * v, dur * 0.45);   // rising "shhk"
      noiseBurst('highpass', 3800, 7000, 0.7, 0.08, 0.1 * v, 0.02);                                                  // the blade's edge
    },
    impact(strength = 0.5, level = 1) {
      const v = userVolume() * level; if (v <= 0.01 || !ready() || !ctx) return;
      if (ctx.currentTime - lastHit < 0.05) return; lastHit = ctx.currentTime;
      const s = Math.max(0, Math.min(1, strength));
      tone(190 - 40 * s, 55, 0.14 + 0.08 * s, (0.22 + 0.16 * s) * v, 'triangle');                                    // the thud
      noiseBurst('bandpass', 2600, 1400, 2.2, 0.1, (0.2 + 0.1 * s) * v, 0.006);                                      // the steel clack
    },
    dispose() { disposed = true; if (ctx) { void ctx.close().catch(() => {}); ctx = null; master = null; } },
  };
}
