// The screen-space side of being hurt (combat-feel.ts plans it): a red edge flash on a hit, arcs at the screen edge pointing at where blows came
// from, and a pulsing vignette at low health (pale blue for a ghost's touch, violet for a boss's magic). Plain DOM over the canvas: a few
// elements made once and restyled, nothing created per hit, and no work at all while nothing is showing. Hidden under prefers-reduced-motion
// except the low-health vignette, which then holds still instead of pulsing.
import { heartbeatGap } from './combat-feel';

const ARCS = 4;
const CSS = `
.hurt-ov{position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:3}
.hurt-ov .fl,.hurt-ov .lo{position:absolute;inset:0;opacity:0;will-change:opacity}
.hurt-ov .fl{background:radial-gradient(ellipse at center,rgba(0,0,0,0) 45%,var(--c,rgba(170,10,16,.75)) 100%)}
.hurt-ov .lo{background:radial-gradient(ellipse at center,rgba(0,0,0,0) 38%,rgba(110,0,8,.85) 100%)}
.hurt-ov .ar{position:absolute;left:50%;top:50%;width:min(42vw,42vh);height:min(42vw,42vh);margin:calc(min(42vw,42vh)/-2) 0 0 calc(min(42vw,42vh)/-2);opacity:0;will-change:transform,opacity}
.hurt-ov .ar i{position:absolute;left:50%;top:-4%;width:46%;height:16%;transform:translateX(-50%);border-radius:50% 50% 0 0/100% 100% 0 0;
  background:radial-gradient(ellipse at 50% 100%,rgba(255,60,40,0) 40%,rgba(255,70,48,.95) 70%,rgba(255,40,30,0) 100%);filter:blur(1px)}
`;
const HUE = { red: 'rgba(170,10,16,.75)', ghost: 'rgba(120,210,230,.7)', magic: 'rgba(150,70,220,.7)' } as const;

export class HurtOverlay {
  readonly el: HTMLElement;
  private flashEl: HTMLElement; private lowEl: HTMLElement; private arcs: { el: HTMLElement; left: number; ang: number }[] = [];
  private flash = 0; private low = 0; private beat = 0; private clock = 0; private nextArc = 0; private reduced = false;
  /** Called on each heartbeat while health is low (the audio thump). */
  onBeat?: (k: number) => void;

  constructor(doc: Document = document) {
    this.el = doc.createElement('div'); this.el.className = 'hurt-ov'; this.el.setAttribute('aria-hidden', 'true');
    const s = doc.createElement('style'); s.textContent = CSS; this.el.append(s);
    this.lowEl = doc.createElement('div'); this.lowEl.className = 'lo'; this.flashEl = doc.createElement('div'); this.flashEl.className = 'fl';
    this.el.append(this.lowEl, this.flashEl);
    for (let i = 0; i < ARCS; i++) { const a = doc.createElement('div'); a.className = 'ar'; a.append(doc.createElement('i')); this.el.append(a); this.arcs.push({ el: a, left: 0, ang: 0 }); }
    try { const mq = matchMedia('(prefers-reduced-motion: reduce)'); this.reduced = mq.matches; mq.addEventListener?.('change', (e) => { this.reduced = e.matches; }); } catch { /* keep motion */ }
  }

  /** A hit: flash the edges at `strength` (0..1) in `hue`; `angle` (rad, 0 = ahead, + = clockwise) shows where it came from, null = unknown. */
  hurt(strength: number, hue: keyof typeof HUE, angle: number | null): void {
    if (strength > 0) { this.flash = Math.max(this.flash, Math.min(1, strength)); this.flashEl.style.setProperty('--c', HUE[hue]); }
    if (angle !== null && Number.isFinite(angle)) { const a = this.arcs[this.nextArc++ % ARCS]!; a.left = 1.1; a.ang = angle; }
  }
  /** Low-health level 0..1 (combat-feel.ts lowHealth). */
  setLow(k: number): void { this.low = Math.max(0, Math.min(1, k)); }
  /** Health is back (healed above half, or respawned aboard): every edge effect goes off at once. */
  clear(): void {
    this.flash = 0; this.flashEl.style.opacity = '0';
    for (const a of this.arcs) { a.left = 0; a.el.style.opacity = '0'; }
    this.low = 0; this.beat = 0; this.lowEl.style.opacity = '0';
  }
  /** Anything showing right now (tests). */
  showing(): boolean { return this.flash > 0 || this.low > 0 || this.arcs.some((a) => a.left > 0); }

  update(dt: number): void {
    this.clock += dt;
    // flash: fast fade
    if (this.flash > 0) { this.flash = Math.max(0, this.flash - dt * 2.6); this.flashEl.style.opacity = this.reduced ? '0' : (this.flash ** 1.3).toFixed(3); }
    // arcs: hold a moment then fade
    for (const a of this.arcs) {
      if (a.left <= 0) continue;
      a.left = Math.max(0, a.left - dt);
      a.el.style.opacity = (Math.min(1, a.left / 0.6)).toFixed(3);
      a.el.style.transform = `rotate(${a.ang.toFixed(3)}rad)`;
    }
    // low health: a heartbeat pulse (two quick swells) on top of a steady edge
    if (this.low > 0) {
      const gap = heartbeatGap(this.low); this.beat += dt;
      if (this.beat >= gap) { this.beat -= gap; this.onBeat?.(this.low); }
      const u = this.beat / gap, pulse = this.reduced ? 0 : Math.max(Math.exp(-((u - 0.05) ** 2) / 0.004), 0.7 * Math.exp(-((u - 0.28) ** 2) / 0.004));
      this.lowEl.style.opacity = (this.low * (0.42 + 0.3 * pulse)).toFixed(3);
    } else if (this.lowEl.style.opacity !== '0') { this.lowEl.style.opacity = '0'; this.beat = 0; }
  }

  dispose(): void { this.el.remove(); }
}
