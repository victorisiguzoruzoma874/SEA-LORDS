// Haptic pulses for combat (combat-feel.ts HAPTIC): a connected gamepad's dual-rumble motors where the browser offers them
// (Gamepad.vibrationActuator), and the phone's vibration motor otherwise (navigator.vibrate, Android browsers). Throttled so a flurry of hits
// is a pattern, not one long buzz; a stronger pulse may cut in over a weaker one. Off when the game is muted or 'haptics' is false in the
// settings (localStorage 'ahoy.settings'). Everything is feature-detected: where nothing is supported every call is a no-op.
import { HAPTIC, type HapticKind } from './combat-feel';

const RANK: Record<HapticKind, number> = { light: 0, block: 1, hurt: 2, heavy: 2, crit: 3, grab: 3, boss: 4 };

function allowed(): boolean {
  try {
    const s = JSON.parse(localStorage.getItem('ahoy.settings') ?? '{}') as { muted?: boolean; haptics?: boolean };
    return s.haptics !== false;
  } catch { return true; }
}

interface Actuator { playEffect?(type: string, p: { duration: number; strongMagnitude: number; weakMagnitude: number; startDelay?: number }): Promise<unknown> }

export class Haptics {
  private until = 0;
  private rank = -1;
  constructor(private now: () => number = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())) {}

  /** Pulse for `kind`, scaled by `scale` (0..1: e.g. a far-off boss slam is weaker). Returns true when a pulse was sent. */
  pulse(kind: HapticKind, scale = 1): boolean {
    if (scale <= 0.05 || !allowed()) return false;
    const t = this.now(), r = RANK[kind];
    if (t < this.until && r <= this.rank) return false;   // a weaker or equal pulse is still running
    const [ms, strong, weak] = HAPTIC[kind], k = Math.max(0, Math.min(1, scale));
    let sent = false;
    try {
      const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
      for (const p of pads) {
        const a = (p as (Gamepad & { vibrationActuator?: Actuator }) | null)?.vibrationActuator;
        if (a?.playEffect) { void a.playEffect('dual-rumble', { duration: ms, strongMagnitude: strong * k, weakMagnitude: weak * k }).catch(() => {}); sent = true; }
      }
      if (!sent && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function' && matchMedia?.('(pointer: coarse)').matches) {
        // a phone has one motor: the pulse length carries the strength (a grab is a double squeeze)
        sent = navigator.vibrate(kind === 'grab' ? [Math.round(ms * 0.45 * k + 20), 60, Math.round(ms * 0.4 * k + 20)] : Math.round(ms * (0.5 + 0.5 * k)));
      }
    } catch { return false; }
    if (sent) { this.until = t + ms; this.rank = r; }
    return sent;
  }
}
