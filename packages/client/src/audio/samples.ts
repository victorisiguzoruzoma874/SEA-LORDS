// Recorded sound effects (public/audio/*.ogg, cut from the RPG Sound Pack by scripts/build-sounds.py). Each sound is a short mono clip, decoded once.
// Everything here fails soft: until a clip has loaded (or if it never does) `play` returns false and the caller's synthesised sound plays instead.
const NAMES = [
  'swing1', 'swing2', 'swing3', 'unsheathe', 'magic', 'spell', 'metal1', 'metal2', 'metal3', 'ring', 'wood', 'armor', 'chain', 'coin1', 'coin2', 'coin3',
  'bite1', 'bite2', 'bite3', 'growl1', 'growl2', 'growl3', 'growl4', 'roar1', 'roar2', 'roar3', 'roar4', 'wail1', 'wail2', 'wail3', 'ghost1',
  'squelch1', 'squelch2', 'step', 'ui1', 'ui2', 'ui3',
  'swim', 'splash', 'cannonhit', 'boom', 'death', 'step2', 'stepgrass', 'steprock', 'stepwood', 'stepwater', 'jump', 'land', 'dive', 'underwater', 'hurt', 'climb',
] as const;
export type SampleName = (typeof NAMES)[number];

export interface SampleBank {
  /** Plays one of `names` (picked at random) through `dest` at `gain` and playback `rate`, starting `delay` s from now. False if none has loaded yet. */
  play(names: readonly SampleName[], dest: AudioNode, gain: number, rate?: number, delay?: number): boolean;
}

export function createSampleBank(ctx: AudioContext, onEnd?: (source: AudioBufferSourceNode) => void): SampleBank {
  const buffers = new Map<string, AudioBuffer>();
  for (const name of NAMES) {
    void fetch(`/audio/${name}.ogg`).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => ctx.decodeAudioData(data)).then((buf) => { buffers.set(name, buf); }).catch(() => { /* synthesised fallback stays */ });
  }
  return {
    play(names, dest, gain, rate = 1, delay = 0) {
      const ready = names.filter((n) => buffers.has(n)); if (!ready.length || gain <= 0.001) return false;
      const source = ctx.createBufferSource(), g = ctx.createGain();
      source.buffer = buffers.get(ready[Math.floor(Math.random() * ready.length)]!)!;
      source.playbackRate.value = Math.max(0.25, rate) * (0.95 + Math.random() * 0.1); g.gain.value = gain;
      source.connect(g).connect(dest); source.start(ctx.currentTime + delay);
      source.onended = () => { source.disconnect(); g.disconnect(); onEnd?.(source); };
      return true;
    },
  };
}
