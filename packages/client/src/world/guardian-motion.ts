// The guardian of the Whisper Steps summit (Varkhen the Oathbreaker, fauna 'oathbreaker') drawn as the Paladin: it stands its guard, prowls, and when you come close it
// fights the air with the whole set of Paladin cuts, one after another with a breath between, never the same two in a row. Visual only: it never touches the player
// (the animals' positions and states come from shared fauna.ts; nothing here moves anything).
import type { FolkFigure } from './folk';
import { locomotionSpeed } from './characters/paladin-motion';

/** The fight, in order. '|' is a longer pause (it resets its stance). Every cut of the Paladin appears: the three combos, the spin, the kick, the leap, the heavy cut, the thrusts. */
export const GUARDIAN_SEQUENCE: readonly string[] = [
  'axeCombo2a', 'axeCombo2b', 'axeCombo2c', '|',
  'axeDown', 'axeBackhand', '|',
  'axeCombo3a', 'axeCombo3b', 'axeKick', '|',
  'axeSpin', '|',
  'axeCombo', 'axeCombo1b', '|',
  'slash', 'slash2', 'heavySlash', '|',
  'bayonetStab', 'daggerStab', '|',
  'axeLeap', '|',
  'slashJump', 'axeLeap2', '|',
];
export type GuardianMode = 'idle' | 'walk' | 'fight';

export class GuardianMotion {
  private loop: string | null = 'Idle';
  private shot: string | null = null;
  private gap = 0;
  private step: number;
  private mode: GuardianMode = 'idle';

  /** `seed` 0..1 picks where in the sequence it starts (two guardians never swing in step). */
  constructor(private readonly fig: FolkFigure, seed = 0) {
    this.step = Math.floor(seed * GUARDIAN_SEQUENCE.length);
    fig.setSpeed(1);
  }

  /** Which clip is playing: a cut while it fights, otherwise the loop. For tests and debugging. */
  get playing(): string | null { return this.shot ?? this.loop; }

  update(dt: number, mode: GuardianMode): void {
    const fig = this.fig;
    if (mode !== this.mode) { this.mode = mode; if (mode !== 'fight') { this.shot = null; this.loop = null; } }
    if (mode === 'fight') {
      if (this.shot && !fig.clipFinished()) return;
      if (this.shot) { this.shot = null; this.gap = 0.3; }
      if (this.gap > 0) { this.gap -= dt; this.rest(fig, 'Idle'); return; }
      const name = GUARDIAN_SEQUENCE[this.step++ % GUARDIAN_SEQUENCE.length];
      if (name === '|') { this.gap = 0.9; this.rest(fig, 'Idle'); return; }
      this.cut(fig, name);
      return;
    }
    const want = mode === 'walk' ? 'Walk' : 'Idle';
    // A prowl, not a march: the clip's own pace is far faster than the guardian's roaming, so it plays at its slowest allowed.
    const speed = want === 'Walk' ? locomotionSpeed(0.5, fig.clipInfo('Walk')?.speed ?? 0) : 1;
    if (this.loop !== want) { fig.playClip(want, { speed, fade: 0.35 }); this.loop = want; }
  }

  private rest(fig: FolkFigure, name: string): void { if (this.loop !== name) { fig.playClip(name, { fade: 0.25 }); this.loop = name; } }
  private cut(fig: FolkFigure, name: string): void {
    // A little slower than a duellist's: it is a hulking guardian, and every cut should read.
    fig.playClip(name, { once: true, speed: 0.9, fade: 0.1, restart: true });
    this.shot = name; this.loop = null;
  }
}
