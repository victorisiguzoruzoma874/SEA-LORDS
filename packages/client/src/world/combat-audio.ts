// Procedural combat sound kit (no assets, like pit-audio.ts): every swing, blow, clash, bite, claw, grab, ghost, landing and boss power is synthesised
// from noise and oscillators, so each has its own voice and costs no download. It grew out of slash-audio.ts (the swish and the blow of the player's
// blade), which now re-exports it.
//
// One small AudioContext, created only after the player has interacted with the page; the Settings mute / volume (localStorage 'ahoy.settings') is
// honoured on every call. A shared reverb send (a generated impulse) gives caves their echo: setSpace(0..1). Each category is throttled so a crowded
// fight never stacks the same sound dozens of times, and every node is disconnected when it ends. With no AudioContext (tests, old browsers) every
// call is a no-op. `level` (0..1) is the distance / importance falloff the caller worked out.

import { createSampleBank, type SampleBank, type SampleName } from '../audio/samples';

/** What a blow struck: decides the sound (and impact-plan.ts the sparks). */
export type Surface = 'flesh' | 'armor' | 'wood' | 'stone' | 'ethereal';
/** The flavour of a boss power (matches each boss's own look: boss-fx-plan.ts palettes). */
export type MagicKind = 'acid' | 'moon' | 'lunar' | 'earth' | 'ghost' | 'rage';
export type SwingLook = 'axe' | 'sword' | 'dagger';

export interface CombatAudio {
  /** A blade cutting the air. `weight` 0..1: a light flick to the heavy finisher. */
  swish(weight?: number, level?: number, look?: SwingLook): void;
  /** A blow landing on `surface`. */
  impact(strength?: number, level?: number, surface?: Surface): void;
  /** Steel on steel: a block (dull) or a parry (bright, ringing). */
  clang(parry: boolean, level?: number): void;
  bite(size?: number, level?: number): void;
  claw(size?: number, level?: number): void;
  growl(size?: number, level?: number): void;
  roar(size?: number, level?: number): void;
  /** A big hand closing on the player (`ghost`: a cold, hollow grip instead of a fleshy one). */
  grab(ghost?: boolean, level?: number): void;
  wail(level?: number): void;
  /** Something heavy landing or pounding the ground. `size` 0..1+ (a wolf to a boss). */
  thud(size?: number, level?: number): void;
  /** A body leaving the ground fast (a pounce, a leap). */
  whoosh(size?: number, level?: number): void;
  /** One footfall of the player's boots on `ground` (grass by default; a ship's deck is wood). */
  step(level?: number, ground?: 'grass' | 'rock' | 'wood' | 'water'): void;
  /** Leaving the ground / touching it again after a jump. */
  jump(level?: number): void;
  land(level?: number): void;
  /** The player is hit: a muffled body blow. */
  bodyHit(strength?: number): void;
  heartbeat(k?: number): void;
  /** A boss gathering power for `sec` seconds. */
  charge(kind: MagicKind, sec: number, level?: number): void;
  /** A boss power going off. `size` 0..1+. */
  blast(kind: MagicKind, size?: number, level?: number): void;
  /** Reverb amount 0..1 (0 = open air, ~0.6 = a cave). */
  setSpace(wet: number): void;
  dispose(): void;
}

function userVolume(): number {
  try {
    const s = JSON.parse(localStorage.getItem('ahoy.settings') ?? '{}') as { muted?: boolean; volume?: number };
    if (s.muted) return 0;
    return typeof s.volume === 'number' ? Math.max(0, Math.min(1, s.volume)) : 0.8;
  } catch { return 0.8; }
}

/** Minimum seconds between two sounds of one category. */
const GAP: Record<string, number> = { jump: 0.3, land: 0.2, swish: 0.07, hit: 0.05, clang: 0.08, bite: 0.12, claw: 0.12, growl: 0.9, roar: 1.6, grab: 0.4, wail: 1.2, step: 0.11, thud: 0.1, whoosh: 0.15, body: 0.12, beat: 0.3, charge: 0.4, blast: 0.12 };
/** Base pitch of each power's ringing tone, and how noisy / bright it is. */
const MAGIC: Record<MagicKind, { f: number; noise: BiquadFilterType; nf: number; tone: OscillatorType; low: number }> = {
  acid: { f: 220, noise: 'bandpass', nf: 900, tone: 'sawtooth', low: 0.5 },
  moon: { f: 660, noise: 'highpass', nf: 3200, tone: 'sine', low: 0.2 },
  lunar: { f: 880, noise: 'highpass', nf: 4200, tone: 'sine', low: 0.15 },
  earth: { f: 70, noise: 'lowpass', nf: 420, tone: 'triangle', low: 1 },
  ghost: { f: 440, noise: 'bandpass', nf: 1400, tone: 'sine', low: 0.35 },
  rage: { f: 140, noise: 'lowpass', nf: 1600, tone: 'sawtooth', low: 0.8 },
};

export function createCombatAudio(): CombatAudio {
  let ctx: AudioContext | null = null, master: GainNode | null = null, dry: GainNode | null = null, wet: GainNode | null = null, noise: AudioBuffer | null = null;
  let disposed = false, space = 0, bank: SampleBank | null = null;
  const last = new Map<string, number>();
  const ready = (): boolean => {
    if (disposed || typeof AudioContext === 'undefined' || (typeof document !== 'undefined' && document.hidden)) return false;
    if (!ctx) {
      const active = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
      if (active === false) return false;
      try { ctx = new AudioContext(); } catch { return false; }
      master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
      dry = ctx.createGain(); dry.connect(master);
      // the room: a 1.6 s impulse of decaying noise, sent to from every sound in proportion to setSpace()
      const conv = ctx.createConvolver(), len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); let s = 7 + c; for (let i = 0; i < len; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = ((s / 4294967296) * 2 - 1) * Math.pow(1 - i / len, 3.2); } }
      conv.buffer = ir; wet = ctx.createGain(); wet.gain.value = space * 0.55; wet.connect(conv).connect(master);
      bank = createSampleBank(ctx);
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noise.getChannelData(0); let s = 11;
      for (let i = 0; i < d.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; d[i] = (s / 4294967296) * 2 - 1; }
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx.state === 'running';
  };
  /** Volume for a sound of category `cat` at `level`, or 0 when it must not play (muted, too soon after the last one, no audio). */
  const gate = (cat: string, level: number): number => {
    const v = userVolume() * Math.max(0, Math.min(1, level)); if (v <= 0.01 || !ready() || !ctx) return 0;
    const t = ctx.currentTime, l = last.get(cat) ?? -9; if (t - l < (GAP[cat] ?? 0.05)) return 0; last.set(cat, t); return v;
  };
  const out = (node: AudioNode): void => { node.connect(dry!); node.connect(wet!); };
  /** A recorded clip (see audio/samples.ts) through the dry + reverb sends; false while it has not loaded, so the caller can synthesise instead. */
  const clip = (names: readonly SampleName[], gain: number, rate = 1, delay = 0): boolean => {
    if (!bank || !dry || !wet) return false;
    const bus = ctx!.createGain(); bus.connect(dry); bus.connect(wet);
    const ok = bank.play(names, bus, gain, rate, delay);
    window.setTimeout(() => bus.disconnect(), 4000 + delay * 1000); return ok;
  };
  /** Filtered noise with a gain envelope; the filter sweeps from `f0` to `f1`. `delay` s from now. */
  const noiseBurst = (type: BiquadFilterType, f0: number, f1: number, q: number, dur: number, peak: number, attack: number, delay = 0, rate = 1): void => {
    if (!ctx || !noise) return;
    const t = ctx.currentTime + delay, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; src.playbackRate.value = rate * (0.9 + Math.random() * 0.25);
    f.type = type; f.Q.value = q; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.max(0.002, attack)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g); out(g); src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
    src.onended = () => { src.disconnect(); f.disconnect(); g.disconnect(); };
  };
  /** An oscillator gliding `from` -> `to` Hz with a fast attack and an exponential tail; optional vibrato (Hz, depth Hz). */
  const tone = (from: number, to: number, dur: number, peak: number, type: OscillatorType, delay = 0, attack = 0.008, vib?: [number, number]): void => {
    if (!ctx) return;
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    let lfo: OscillatorNode | null = null, lg: GainNode | null = null;
    if (vib) { lfo = ctx.createOscillator(); lg = ctx.createGain(); lfo.frequency.value = vib[0]; lg.gain.value = vib[1]; lfo.connect(lg).connect(o.frequency); lfo.start(t); lfo.stop(t + dur + 0.02); }
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); out(g); o.start(t); o.stop(t + dur + 0.02);
    o.onended = () => { o.disconnect(); g.disconnect(); lfo?.disconnect(); lg?.disconnect(); };
  };
  /** A struck metal body: inharmonic partials that ring and die at different rates (a bell-like clank, not a beep). */
  const metal = (base: number, dur: number, peak: number, bright: number): void => {
    const ratios = [1, 1.483, 1.932, 2.546, 3.13];
    ratios.forEach((r, i) => tone(base * r, base * r * 0.995, dur * (1 - i * 0.14), peak * (i === 0 ? 0.55 : 0.32 * (bright - i * 0.12)), 'sine', 0, 0.002));
  };

  return {
    swish(weight = 0.5, level = 1, look = 'sword') {
      const v = gate('swish', level); if (!v) return;
      const w = Math.max(0, Math.min(1, weight));
      if (look === 'axe') {
        if (clip(['swing1', 'swing2', 'swing3'], 0.9 * v, 0.6 - 0.08 * w)) { tone(95, 60, 0.4, 0.12 * v, 'sine', 0, 0.2); return; }
        // a heavy head through the air: a broad low "whuum" with a rising edge on top
        const dur = 0.34 + 0.16 * w;
        noiseBurst('bandpass', 520, 1900, 1.1, dur, (0.34 + 0.2 * w) * v, dur * 0.55);
        tone(95, 60, dur, 0.12 * v, 'sine', 0, dur * 0.5);
        noiseBurst('highpass', 2600, 4800, 0.7, 0.1, 0.06 * v, 0.03, dur * 0.4);
      } else {
        if (clip(look === 'dagger' ? ['swing2', 'swing3'] : ['swing1', 'swing2', 'swing3'], (0.55 + 0.3 * w) * v, (look === 'dagger' ? 1.15 : 1.0) - 0.15 * w)) return;
        const short = look === 'dagger', dur = (short ? 0.13 : 0.2) + 0.14 * w;
        noiseBurst('bandpass', (short ? 2600 : 1500) + 500 * (1 - w), (short ? 6800 : 5200) - 1200 * w, 1.4, dur, (0.28 + 0.2 * w) * v * (short ? 0.75 : 1), dur * 0.45);
        noiseBurst('highpass', 3800, 7000, 0.7, 0.08, 0.1 * v, 0.02);   // the blade's edge
      }
    },
    impact(strength = 0.5, level = 1, surface = 'flesh') {
      const v = gate('hit', level); if (!v) return;
      const s = Math.max(0, Math.min(1, strength));
      switch (surface) {
        case 'armor': if (clip(['metal1', 'metal2', 'metal3'], 0.85 * v, 0.9 + 0.2 * (1 - s))) { clip(['armor'], 0.35 * v, 1, 0.01); tone(170, 70, 0.12, 0.16 * v, 'triangle'); break; } metal(620 + 180 * (1 - s), 0.32 + 0.2 * s, (0.2 + 0.12 * s) * v, 1); noiseBurst('bandpass', 4200, 2200, 1.5, 0.06, 0.22 * v, 0.002); tone(170, 70, 0.12, 0.16 * v, 'triangle'); break;
        case 'wood': if (clip(['wood'], 0.95 * v, 0.9 + 0.2 * (1 - s))) break; tone(520, 380, 0.09, 0.24 * v, 'triangle'); tone(790, 600, 0.07, 0.14 * v, 'triangle', 0.004); noiseBurst('bandpass', 1400, 700, 2.4, 0.12, 0.18 * v, 0.003); break;
        case 'stone': noiseBurst('lowpass', 2200, 300, 0.8, 0.22 + 0.1 * s, (0.3 + 0.15 * s) * v, 0.003); tone(120, 45, 0.25, 0.2 * v, 'sine'); break;
        case 'ethereal': tone(1400, 520, 0.4, 0.12 * v, 'sine', 0, 0.01, [7, 30]); tone(2100, 900, 0.32, 0.07 * v, 'sine', 0.01); noiseBurst('bandpass', 3000, 1200, 3, 0.35, 0.1 * v, 0.02); break;
        default:   // flesh: the thud, a wet crunch under it
          clip(['squelch1', 'squelch2'], 0.4 * v, 1.1 - 0.3 * s, 0.01);
          tone(190 - 40 * s, 55, 0.14 + 0.08 * s, (0.22 + 0.16 * s) * v, 'triangle');
          noiseBurst('lowpass', 1600, 300, 1.2, 0.12 + 0.06 * s, (0.2 + 0.12 * s) * v, 0.004);
          noiseBurst('bandpass', 2600, 1400, 2.2, 0.08, 0.12 * v, 0.006);
      }
    },
    clang(parry, level = 1) {
      const v = gate('clang', level); if (!v) return;
      if (parry) { if (clip(['ring'], 0.9 * v)) { noiseBurst('highpass', 5200, 9000, 0.8, 0.12, 0.12 * v, 0.002); return; } metal(980, 0.85, 0.3 * v, 1.2); noiseBurst('highpass', 5200, 9000, 0.8, 0.12, 0.2 * v, 0.002); }
      else { if (clip(['metal3', 'metal2'], 0.85 * v, 0.8)) { tone(150, 80, 0.16, 0.18 * v, 'triangle'); return; } metal(540, 0.45, 0.24 * v, 0.8); tone(150, 80, 0.16, 0.18 * v, 'triangle'); noiseBurst('bandpass', 2400, 1200, 1.4, 0.08, 0.16 * v, 0.002); }
    },
    bite(size = 0.5, level = 1) {
      const v = gate('bite', level); if (!v) return;
      const k = Math.max(0.2, Math.min(1.5, size));
      if (clip(['bite1', 'bite2', 'bite3'], 0.8 * v, Math.max(0.65, Math.min(1.2, 1.3 - 0.45 * k)))) { tone(170 / k, 90 / k, 0.18, 0.1 * v, 'sawtooth', 0, 0.01); return; }
      noiseBurst('bandpass', 2200 / k, 900 / k, 2.5, 0.05, 0.3 * v, 0.002);   // the jaws slam
      noiseBurst('bandpass', 1800 / k, 700 / k, 2.5, 0.05, 0.24 * v, 0.002, 0.07);
      tone(170 / k, 90 / k, 0.18, 0.16 * v, 'sawtooth', 0, 0.01);   // the snarl under it
    },
    claw(size = 0.5, level = 1) {
      const v = gate('claw', level); if (!v) return;
      const k = Math.max(0.2, Math.min(1.5, size));
      for (let i = 0; i < 3; i++) noiseBurst('highpass', 3200 / k, 1600 / k, 1.2, 0.07, (0.18 - i * 0.03) * v, 0.004, i * 0.035);   // three rakes
      tone(140 / k, 80 / k, 0.15, 0.08 * v, 'sawtooth');
    },
    growl(size = 0.5, level = 1) {
      const v = gate('growl', level); if (!v) return;
      const k = Math.max(0.2, Math.min(1.8, size));
      if (clip(['growl1', 'growl2', 'growl3', 'growl4'], 0.85 * v, Math.max(0.6, Math.min(1.2, 1.25 - 0.4 * k)))) return;
      tone(110 / k, 85 / k, 0.7, 0.13 * v, 'sawtooth', 0, 0.12, [22, 14 / k]);
      noiseBurst('lowpass', 700 / k, 300 / k, 1, 0.7, 0.1 * v, 0.15, 0, 0.6);
    },
    roar(size = 1, level = 1) {
      const v = gate('roar', level); if (!v) return;
      const k = Math.max(0.4, Math.min(2.2, size)), dur = 0.9 + 0.5 * k;
      if (clip(k < 0.9 ? ['roar1', 'roar2'] : ['roar3', 'roar4'], 0.95 * v, Math.max(0.7, Math.min(1.1, 1.2 - 0.3 * k)))) { tone(90 / k, 50 / k, dur * 0.6, 0.1 * v, 'sine', 0, 0.1); return; }
      tone(150 / k, 70 / k, dur, 0.2 * v, 'sawtooth', 0, 0.18, [11, 9 / k]);
      tone(225 / k, 105 / k, dur * 0.9, 0.1 * v, 'sawtooth', 0.02, 0.2);
      noiseBurst('lowpass', 1800 / k, 380 / k, 0.9, dur, 0.24 * v, 0.2, 0, 0.7);
    },
    grab(ghost = false, level = 1) {
      const v = gate('grab', level); if (!v) return;
      if (ghost) { if (clip(['ghost1'], 0.8 * v)) return; tone(300, 180, 0.55, 0.14 * v, 'sine', 0, 0.05, [5, 18]); noiseBurst('bandpass', 1200, 500, 4, 0.5, 0.16 * v, 0.06); tone(2300, 1500, 0.4, 0.04 * v, 'sine', 0.05); }
      else { noiseBurst('lowpass', 900, 250, 1, 0.18, 0.32 * v, 0.004); tone(95, 55, 0.22, 0.24 * v, 'sine'); noiseBurst('bandpass', 1500, 900, 1.5, 0.12, 0.12 * v, 0.01, 0.05); }
    },
    wail(level = 1) {
      const v = gate('wail', level); if (!v) return;
      if (clip(['wail1', 'wail2', 'wail3'], 0.8 * v)) return;
      tone(620, 410, 1.1, 0.09 * v, 'sine', 0, 0.3, [5.5, 22]);
      tone(930, 640, 1.0, 0.04 * v, 'sine', 0.06, 0.35, [6.2, 30]);
      noiseBurst('bandpass', 2400, 900, 5, 1.0, 0.07 * v, 0.3, 0, 0.5);
    },
    thud(size = 0.5, level = 1) {
      const v = gate('thud', level); if (!v) return;
      const k = Math.max(0.2, Math.min(2, size));
      tone(85 / Math.sqrt(k), 38, 0.2 + 0.2 * k, (0.2 + 0.14 * k) * v, 'sine', 0, 0.004);
      noiseBurst('lowpass', 900, 160, 0.8, 0.18 + 0.2 * k, (0.14 + 0.1 * k) * v, 0.004);
    },
    whoosh(size = 0.5, level = 1) {
      const v = gate('whoosh', level); if (!v) return;
      const k = Math.max(0.2, Math.min(2, size)), dur = 0.25 + 0.15 * k;
      noiseBurst('bandpass', 380 / k + 200, 1600 / k + 300, 0.9, dur, 0.18 * v, dur * 0.6);
    },
    step(level = 1, ground = 'grass') {
      if (ground === 'water') return;   // no sound in the water
      const v = gate('step', level); if (!v) return;
      const set: readonly SampleName[] = ground === 'wood' ? ['stepwood'] : ground === 'rock' ? ['steprock'] : ['stepgrass', 'step2', 'step'];
      if (!clip(set, 0.55 * v, 0.92 + Math.random() * 0.16)) { tone(110, 60, 0.07, 0.07 * v, 'sine', 0, 0.004); noiseBurst('lowpass', 900, 250, 0.8, 0.08, 0.06 * v, 0.004); }
    },
    jump(level = 1) { const v = gate('jump', level); if (v) clip(['jump'], 0.7 * v); },
    land(level = 1) { const v = gate('land', level); if (!v) return; if (!clip(['land'], 0.75 * v)) tone(110, 55, 0.1, 0.1 * v, 'sine', 0, 0.004); },
    bodyHit(strength = 0.5) {
      const v = gate('body', 1); if (!v) return;
      const s = Math.max(0, Math.min(1, strength));
      clip(['hurt'], (0.55 + 0.25 * s) * v, 0.95 + Math.random() * 0.1);
      clip(['armor', 'chain'], 0.3 * v, 0.9, 0.005);
      tone(120, 48, 0.2 + 0.1 * s, (0.26 + 0.18 * s) * v, 'sine', 0, 0.003);
      noiseBurst('lowpass', 1200, 200, 0.9, 0.16, (0.18 + 0.1 * s) * v, 0.003);
    },
    heartbeat(k = 0.5) {
      const v = gate('beat', 1); if (!v) return;
      const a = (0.12 + 0.14 * Math.max(0, Math.min(1, k))) * v;
      tone(62, 42, 0.16, a, 'sine', 0, 0.01); tone(58, 40, 0.14, a * 0.75, 'sine', 0.2, 0.01);   // lub - dub
    },
    charge(kind, sec, level = 1) {
      const v = gate('charge', level); if (!v || !ctx) return;
      const m = MAGIC[kind], d = Math.max(0.3, Math.min(4, sec));
      if (kind === 'moon' || kind === 'lunar' || kind === 'ghost') clip(['spell'], 0.55 * v, Math.max(0.7, Math.min(1.4, 2.4 / d)));
      // a rising swell: the tone climbs a fifth, the noise opens up, a low bed under it for the heavy powers
      tone(m.f, m.f * 1.5, d, 0.1 * v, m.tone, 0, d * 0.85, kind === 'acid' ? [9, m.f * 0.06] : kind === 'ghost' ? [5, 20] : undefined);
      noiseBurst(m.noise, m.nf * 0.4, m.nf * 1.3, 1.2, d, 0.1 * v, d * 0.9);
      if (m.low > 0.3) tone(55, 75, d, 0.12 * m.low * v, 'sine', 0, d * 0.8);
    },
    blast(kind, size = 1, level = 1) {
      const v = gate('blast', level); if (!v) return;
      const m = MAGIC[kind], k = Math.max(0.3, Math.min(2.5, size)), dur = 0.5 + 0.4 * k;
      if (kind !== 'earth' && kind !== 'rage') clip(['magic'], 0.85 * v, kind === 'ghost' ? 0.8 : kind === 'acid' ? 0.9 : 1.1 - 0.15 * Math.min(1, k));
      noiseBurst('lowpass', 3200, 140, 0.7, dur, (0.3 + 0.12 * k) * v, 0.006);    // the boom
      tone(80 / Math.sqrt(k), 32, dur, (0.22 + 0.1 * k) * m.low * v + 0.06 * v, 'sine', 0, 0.004);
      tone(m.f * 1.5, m.f * 0.6, dur * 0.8, 0.09 * v, m.tone === 'sawtooth' ? 'triangle' : m.tone, 0, 0.004);   // the power's own colour
      if (kind === 'moon' || kind === 'lunar') noiseBurst('highpass', 6000, 3500, 0.7, dur * 0.7, 0.1 * v, 0.01);   // a glassy shimmer
      if (kind === 'acid') for (let i = 0; i < 3; i++) noiseBurst('bandpass', 700 + i * 300, 300, 6, 0.09, 0.1 * v, 0.004, 0.1 + i * 0.07);   // sizzling pops
    },
    setSpace(w) { space = Math.max(0, Math.min(1, w)); if (wet && ctx) wet.gain.setTargetAtTime(space * 0.55, ctx.currentTime, 0.3); },
    dispose() { disposed = true; if (ctx) { void ctx.close().catch(() => {}); ctx = null; master = null; dry = null; wet = null; } },
  };
}
