// The world map (M): a big, detailed overlay of the whole world. Drag to pan, wheel / + / - to zoom, F or the button to follow
// yourself, M / Esc / ✕ to close. Same drawing as the minimap (map-draw.ts) with the detail a big map has room for.
import type { Store } from '../state/store';
import { getOnFoot } from '../world/onfoot';
import { h, button } from './dom';
import { drawMap, type MapMark } from './map-draw';
import { terrain } from './map-terrain';

const MIN_ZOOM = 1, MAX_ZOOM = 6;

export class WorldMap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private tip: HTMLDivElement;
  private open = false;
  private cssW = 0; private cssH = 0; private dpr = 1;
  private zoom = 1; private cx = 0; private cz = 0;
  private marks: MapMark[] = [];
  private drag: { x: number; y: number; cx: number; cz: number; moved: boolean } | null = null;
  private raf = 0;
  private store: Store;
  onToggle: (open: boolean) => void = () => {};

  constructor(store: Store) {
    this.store = store;
    this.canvas = h('canvas', 'world-map-canvas', { 'aria-label': 'World map' });
    this.ctx = this.canvas.getContext('2d')!;
    this.tip = h('div', 'world-map-tip');
    this.tip.hidden = true;
    const close = button('✕', 'world-map-close ui-btn is-sm', () => this.setOpen(false), { 'aria-label': 'Close map', title: 'Close (M / Esc)' });
    const follow = button('Find me', 'ui-btn is-sm', () => this.focusYou(), { title: 'Centre on yourself (F)' });
    const zin = button('+', 'ui-btn is-sm', () => this.zoomBy(1.5), { 'aria-label': 'Zoom in', title: 'Zoom in (+)' });
    const zout = button('−', 'ui-btn is-sm', () => this.zoomBy(1 / 1.5), { 'aria-label': 'Zoom out', title: 'Zoom out (−)' });
    const legend = h('div', 'world-map-legend', null,
      h('span', 'wl wl-boss', null, 'Boss lair'), h('span', 'wl wl-cave', null, 'Cave'), h('span', 'wl wl-merchant', null, 'Merchant'),
      h('span', 'wl wl-pier', null, 'Pier'), h('span', 'wl wl-landing', null, 'Landing'), h('span', 'wl wl-poi', null, 'Landmark (zoom in)'));
    const bar = h('div', 'world-map-bar', null, h('h2', 'world-map-title', null, 'World Map'), h('div', 'world-map-tools', null, zout, zin, follow, close));
    this.el = h('div', 'world-map', { role: 'dialog', 'aria-label': 'World map', hidden: true }, h('div', 'world-map-card panel', null, bar, h('div', 'world-map-stage', null, this.canvas, this.tip), legend,
      h('div', 'world-map-help muted small', null, 'Drag to pan · wheel to zoom · M or Esc to close')));
    this.el.hidden = true;
    this.el.addEventListener('pointerdown', (e) => { if (e.target === this.el) this.setOpen(false); });
    this.canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomBy(e.deltaY < 0 ? 1.25 : 0.8, e); }, { passive: false });
    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.drag = { x: e.clientX, y: e.clientY, cx: this.cx, cz: this.cz, moved: false };
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (this.drag) {
        const dx = e.clientX - this.drag.x, dz = e.clientY - this.drag.y;
        if (Math.abs(dx) + Math.abs(dz) > 3) this.drag.moved = true;
        const ppm = this.ppm();
        this.cx = this.drag.cx - dx / ppm; this.cz = this.drag.cz - dz / ppm;
        this.clamp();
        this.tip.hidden = true;
        return;
      }
      this.hover(e);
    });
    const end = (e: PointerEvent) => { this.drag = null; try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* not captured */ } };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
    this.canvas.addEventListener('pointerleave', () => { this.tip.hidden = true; });
    window.addEventListener('keydown', (e) => {
      if (!this.open || e.repeat) return;
      if (e.key === '+' || e.key === '=') { this.zoomBy(1.5); e.preventDefault(); }
      else if (e.key === '-' || e.key === '_') { this.zoomBy(1 / 1.5); e.preventDefault(); }
      else if (e.code === 'KeyF') { this.focusYou(); e.preventDefault(); }
    });
  }

  get isOpen(): boolean { return this.open; }
  toggle(): void { this.setOpen(!this.open); }

  setOpen(on: boolean): void {
    if (on === this.open) return;
    this.open = on;
    this.el.hidden = !on;
    this.tip.hidden = true;
    if (on) { this.zoom = 1; this.cx = 0; this.cz = 0; this.loop(); } else cancelAnimationFrame(this.raf);
    this.onToggle(on);
  }

  private loop = (): void => {
    if (!this.open) return;
    this.draw();
    this.raf = requestAnimationFrame(this.loop);
  };

  /** Canvas pixels per metre: at zoom 1 the whole world fits the shorter side. */
  private ppm(): number { return (Math.min(this.cssW, this.cssH) / this.store.worldSize) * this.zoom; }

  private clamp(): void {
    const half = this.store.worldSize / 2, ppm = this.ppm();
    const lim = (size: number) => Math.max(0, half - size / ppm / 2 + 120);
    this.cx = Math.max(-lim(this.cssW), Math.min(lim(this.cssW), this.cx));
    this.cz = Math.max(-lim(this.cssH), Math.min(lim(this.cssH), this.cz));
  }

  private zoomBy(f: number, at?: WheelEvent): void {
    const before = this.ppm();
    const r = this.canvas.getBoundingClientRect();
    const mx = at ? at.clientX - r.left : this.cssW / 2, my = at ? at.clientY - r.top : this.cssH / 2;
    const wx = this.cx + (mx - this.cssW / 2) / before, wz = this.cz + (my - this.cssH / 2) / before;
    this.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom * f));
    const after = this.ppm();
    this.cx = wx - (mx - this.cssW / 2) / after; this.cz = wz - (my - this.cssH / 2) / after;
    this.clamp();
  }

  private focusYou(): void {
    const snap = this.store.snapshot;
    const w = getOnFoot()?.walker();
    const ship = snap?.you ? snap.ships.find((s) => s.id === snap.you!.shipId) : undefined;
    const p = w ?? ship;
    if (!p) return;
    this.zoom = Math.max(this.zoom, 3);
    this.cx = p.x; this.cz = p.z;
    this.clamp();
  }

  private hover(e: PointerEvent): void {
    const r = this.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best: MapMark | null = null, bd = Infinity;
    for (const m of this.marks) { const d = (m.x - x) ** 2 + (m.y - y) ** 2; if (d <= Math.max(81, m.r * m.r) && d < bd) { bd = d; best = m; } }
    if (!best) { this.tip.hidden = true; return; }
    this.tip.replaceChildren(h('strong', null, null, best.name), ...(best.sub ? [h('span', null, null, best.sub)] : []));
    this.tip.style.left = `${Math.min(x + 14, this.cssW - 190)}px`;
    this.tip.style.top = `${Math.max(4, y - 10)}px`;
    this.tip.hidden = false;
  }

  private resize(): boolean {
    const r = this.canvas.getBoundingClientRect();
    const w = Math.round(r.width), hh = Math.round(r.height), dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w <= 0 || hh <= 0) return false;
    if (w !== this.cssW || hh !== this.cssH || dpr !== this.dpr) {
      this.cssW = w; this.cssH = hh; this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(hh * dpr);
      this.clamp();
    }
    return true;
  }

  private draw(): void {
    if (!this.store.snapshot || !this.resize()) return;
    terrain().step(8);
    this.marks = drawMap(this.ctx, { w: this.cssW, h: this.cssH, cx: this.cx, cz: this.cz, ppm: this.ppm() }, this.store, true, this.dpr);
  }
}
