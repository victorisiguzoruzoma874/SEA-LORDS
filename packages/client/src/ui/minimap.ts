// Corner minimap (canvas 2D): the whole world in a small square at the bottom left of the screen, with the relief of every
// island, caves, boss lairs, merchants, landings and piers (map-draw.ts). The big, zoomable version opens with M (world-map.ts).
import type { Store } from '../state/store';
import { h } from './dom';
import { drawMap, type MapMark } from './map-draw';
import { terrain } from './map-terrain';

export { pierHighlighted } from './map-draw';

export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private cssSize = 0;
  private dpr = 1;
  /** Marks drawn last frame (canvas px), for the hover tooltip. */
  private marks: MapMark[] = [];

  constructor() {
    this.canvas = h('canvas', 'minimap-canvas', { 'aria-label': 'Minimap (M opens the world map)' });
    this.ctx = this.canvas.getContext('2d')!;
    this.canvas.addEventListener('mousemove', (e) => {
      const r = this.canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      let best = '', bd = 81;
      for (const m of this.marks) { const d = (m.x - x) ** 2 + (m.y - y) ** 2; if (d < bd) { bd = d; best = m.sub ? `${m.name} · ${m.sub}` : m.name; } }
      if (this.canvas.title !== best) this.canvas.title = best;
    });
    this.el = h('div', 'minimap panel', null, this.canvas,
      h('div', 'minimap-legend', null,
        h('span', 'lg lg-ally', null, 'Ally'),
        h('span', 'lg lg-enemy', null, 'Enemy'),
        h('span', 'lg lg-npc', null, 'NPC'),
        h('span', 'lg lg-coin', null, 'Merchant'),
        h('span', 'lg lg-boss', null, 'Boss'),
        h('span', 'lg lg-cave', null, 'Cave')));
  }

  private resize(): boolean {
    const size = Math.round(this.canvas.clientWidth);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (size <= 0) return false;
    if (size !== this.cssSize || dpr !== this.dpr) {
      this.cssSize = size;
      this.dpr = dpr;
      this.canvas.width = Math.round(size * dpr);
      this.canvas.height = Math.round(size * dpr);
    }
    return true;
  }

  draw(store: Store): void {
    if (!store.snapshot || !this.resize()) return;
    terrain().step(4); // the relief is built a few ms a frame, the first time only
    const S = this.cssSize;
    this.marks = drawMap(this.ctx, { w: S, h: S, cx: 0, cz: 0, ppm: S / store.worldSize }, store, false, this.dpr);
  }
}
