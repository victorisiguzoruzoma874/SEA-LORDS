// Shaded relief of every island, drawn once into small off-screen canvases from the real ground height (groundY), so the maps
// show the land as it is: beaches, meadows, hills, rock and summits, hill-shading from the north-west, contour lines and a
// dark coast line. Built a few milliseconds per frame (about 2 s in all) so the page never hitches; until a tile is ready
// the maps fall back to a plain sandy blob. The sea around each island is transparent past the shelf, so each map's own sea
// shows through.
import { ISLANDS, groundY, type IslandDef } from '@ahoy/shared';
import { CONTOUR_M, TILE_M, landColor, shallowColor, tileRect, type TileRect } from './map-model';

interface Tile { isl: IslandDef; rect: TileRect; heights: Float32Array; row: number; canvas: HTMLCanvasElement | null }

export class TerrainCache {
  private tiles: Tile[] = ISLANDS.map((isl) => {
    const rect = tileRect(isl);
    return { isl, rect, heights: new Float32Array(rect.px * rect.px), row: 0, canvas: null };
  });

  get ready(): boolean { return this.tiles.every((t) => t.canvas); }

  /** Work on the next unfinished tile for about `budgetMs`. Returns true while there is more to do. */
  step(budgetMs = 6): boolean {
    const end = performance.now() + budgetMs;
    while (performance.now() < end) {
      const t = this.tiles.find((x) => !x.canvas);
      if (!t) return false;
      const { px, x0, z0 } = t.rect;
      // Heights, row by row.
      while (t.row < px && performance.now() < end) {
        const z = z0 + (t.row + 0.5) * TILE_M;
        for (let i = 0; i < px; i++) t.heights[t.row * px + i] = groundY(x0 + (i + 0.5) * TILE_M, z);
        t.row++;
      }
      if (t.row >= px) t.canvas = this.shade(t);
    }
    return !this.ready;
  }

  /** Draw every finished tile. `toX` / `toY` map world metres to canvas pixels; `ppm` is canvas pixels per metre. */
  draw(ctx: CanvasRenderingContext2D, toX: (x: number) => number, toY: (z: number) => number, ppm: number): void {
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const t of this.tiles) {
      if (!t.canvas) continue;
      ctx.drawImage(t.canvas, toX(t.rect.x0), toY(t.rect.z0), t.rect.size * ppm, t.rect.size * ppm);
    }
  }

  /** Is this island's relief ready? (The fallback blob is drawn only for the others.) */
  has(islandId: string): boolean { return !!this.tiles.find((t) => t.isl.id === islandId)?.canvas; }

  private shade(t: Tile): HTMLCanvasElement {
    const { px } = t.rect, H = t.heights;
    const cv = document.createElement('canvas');
    cv.width = cv.height = px;
    const g = cv.getContext('2d')!;
    const img = g.createImageData(px, px), d = img.data;
    const at = (i: number, j: number): number => H[Math.max(0, Math.min(px - 1, j)) * px + Math.max(0, Math.min(px - 1, i))]!;
    // Light from the north-west (up-left on the map), a little above the horizon; relief exaggerated so low hills read.
    const L = { x: -0.55, y: 0.62, z: -0.55 }, ll = Math.hypot(L.x, L.y, L.z);
    for (let j = 0; j < px; j++) for (let i = 0; i < px; i++) {
      const h = H[j * px + i]!, o = (j * px + i) * 4;
      if (h <= 0) {
        const s = shallowColor(-h);
        // Fade out toward the tile's edge as well, so a square never shows against the open sea.
        const e = Math.min(i, j, px - 1 - i, px - 1 - j) / (px * 0.1), edge = e >= 1 ? 1 : e * e * (3 - 2 * e);
        d[o] = s.c[0]; d[o + 1] = s.c[1]; d[o + 2] = s.c[2]; d[o + 3] = Math.round(s.a * edge * 255);
        continue;
      }
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * TILE_M), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * TILE_M);
      const nx = -dx * 3.2, nz = -dz * 3.2, nl = Math.hypot(nx, 1, nz);
      const lit = (nx * L.x + 1 * L.y + nz * L.z) / (nl * ll);
      const k = Math.max(0.55, Math.min(1.3, 0.78 + lit * 0.62));
      const c = landColor(h);
      let r = c[0] * k, gg = c[1] * k, b = c[2] * k;
      // Contour lines where the next band starts (right / below).
      if (h > 2 && (Math.floor(h / CONTOUR_M) !== Math.floor(at(i + 1, j) / CONTOUR_M) || Math.floor(h / CONTOUR_M) !== Math.floor(at(i, j + 1) / CONTOUR_M))) { r *= 0.8; gg *= 0.8; b *= 0.8; }
      // Coast line: land touching water.
      if (at(i + 1, j) <= 0 || at(i - 1, j) <= 0 || at(i, j + 1) <= 0 || at(i, j - 1) <= 0) { r = r * 0.55 + 40 * 0.45; gg = gg * 0.55 + 70 * 0.45; b = b * 0.55 + 50 * 0.45; }
      d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    // The heights are no longer needed once shaded.
    t.heights = new Float32Array(0);
    return cv;
  }
}

let shared: TerrainCache | null = null;
/** The one cache the minimap and the world map share. */
export function terrain(): TerrainCache { return (shared ??= new TerrainCache()); }
