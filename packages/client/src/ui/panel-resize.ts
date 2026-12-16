// Resizable HUD sheets. On phones, iPads and small windows the ship / repairs / crew / cargo panels open as a sheet (responsive-hud.css). A grip in the
// sheet's bottom-right corner drags its width and height (mouse, finger or pen), a double tap puts it back, and the size is remembered per panel.
// The CSS caps both sizes to the room the sheet is allowed (never over a control), so a saved size from a bigger screen can never cover the controls here.
// Pure maths (clampSize, parseSizes) is unit-tested in panel-resize.test.ts; the DOM part is attachResize().

export interface PanelSize { w: number; h: number }
export const MIN_SIZE: Readonly<PanelSize> = { w: 200, h: 110 };
export const STORE_KEY = 'ahoy.panelSizes';

/** Keep a dragged size between the minimum and what fits on screen (a sheet is never larger than the viewport less a margin). */
export function clampSize(s: PanelSize, vp: { w: number; h: number }, margin = 8): PanelSize {
  const maxW = Math.max(MIN_SIZE.w, vp.w - 2 * margin), maxH = Math.max(MIN_SIZE.h, vp.h - 2 * margin);
  return { w: Math.round(Math.min(maxW, Math.max(MIN_SIZE.w, s.w))), h: Math.round(Math.min(maxH, Math.max(MIN_SIZE.h, s.h))) };
}

/** localStorage is untrusted: keep only finite numbers, clamped to sane bounds, for the known panel ids. */
export function parseSizes(raw: string | null, ids: readonly string[]): Record<string, PanelSize> {
  const out: Record<string, PanelSize> = {};
  if (!raw) return out;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return out; }
  if (!data || typeof data !== 'object') return out;
  for (const id of ids) {
    const v = (data as Record<string, unknown>)[id] as { w?: unknown; h?: unknown } | undefined;
    if (v && typeof v.w === 'number' && typeof v.h === 'number' && Number.isFinite(v.w) && Number.isFinite(v.h)) out[id] = clampSize({ w: v.w, h: v.h }, { w: 4000, h: 4000 });
  }
  return out;
}

function load(ids: readonly string[]): Record<string, PanelSize> {
  try { return parseSizes(localStorage.getItem(STORE_KEY), ids); } catch { return {}; }
}
function save(all: Record<string, PanelSize>): void {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(all)); } catch { /* private mode: the size just isn't remembered */ }
}

/** Add a resize grip to a sheet element and apply its saved size (as --ps-w / --ps-h, which the compact-sheet CSS reads). */
export function attachResize(el: HTMLElement, id: string, ids: readonly string[]): void {
  const sizes = load(ids);
  const apply = (s: PanelSize | undefined): void => {
    if (s) { el.style.setProperty('--ps-w', `${s.w}px`); el.style.setProperty('--ps-h', `${s.h}px`); }
    else { el.style.removeProperty('--ps-w'); el.style.removeProperty('--ps-h'); }
  };
  apply(sizes[id]);

  const grip = document.createElement('div');
  grip.className = 'panel-grip';
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-label', 'Resize panel (double tap to reset)');
  grip.title = 'Drag to resize · double tap to reset';
  el.append(grip);

  let drag: { pointerId: number; startX: number; startY: number; w: number; h: number } | null = null;
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    const r = el.getBoundingClientRect();
    drag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, w: r.width, h: r.height };
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    el.classList.add('is-resizing');
  });
  grip.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    e.preventDefault();
    const next = clampSize({ w: drag.w + e.clientX - drag.startX, h: drag.h + e.clientY - drag.startY }, { w: window.innerWidth, h: window.innerHeight });
    apply(next); sizes[id] = next;
  });
  const end = (e: PointerEvent): void => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag = null; el.classList.remove('is-resizing');
    if (sizes[id]) save(sizes);
  };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('dblclick', (e) => { e.preventDefault(); delete sizes[id]; apply(undefined); save(sizes); });
}

// ───────── Zoom handle (the station bar) ─────────
// The bottom station bar (crew stations, prompt, hint) is not a sheet, so it scales instead: a handle on its top-right corner drags it larger (right / up)
// or smaller (left / down); a double tap resets. CSS `zoom` keeps the layout honest (the bar really takes the room it shows).

export const ZOOM = { min: 0.7, max: 1.6 };
export const ZOOM_KEY = 'ahoy.stationZoom';
export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, z)) * 100) / 100 : 1);
/** A drag of (dx, dy) px from `start`: right and up grow it (about 200 px for +100 %). */
export const dragZoom = (start: number, dx: number, dy: number): number => clampZoom(start * (1 + (dx - dy) / 200));

export function attachZoom(el: HTMLElement, key = ZOOM_KEY): void {
  let zoom = 1;
  try { zoom = clampZoom(Number(localStorage.getItem(key) ?? 1)); } catch { /* ignore */ }
  const apply = (z: number): void => { zoom = z; if (z === 1) el.style.removeProperty('--zoom'); else el.style.setProperty('--zoom', String(z)); };
  apply(zoom);
  const grip = document.createElement('div');
  grip.className = 'zoom-grip';
  grip.setAttribute('role', 'separator');
  grip.setAttribute('aria-label', 'Resize the station bar (double tap to reset)');
  grip.title = 'Drag to resize · double tap to reset';
  el.append(grip);
  let drag: { id: number; x: number; y: number; z: number } | null = null;
  const persist = (): void => { try { localStorage.setItem(key, String(zoom)); } catch { /* ignore */ } };
  grip.addEventListener('pointerdown', (e) => {
    e.preventDefault(); e.stopPropagation();
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, z: zoom };
    try { grip.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  grip.addEventListener('pointermove', (e) => { if (drag && e.pointerId === drag.id) { e.preventDefault(); apply(dragZoom(drag.z, e.clientX - drag.x, e.clientY - drag.y)); } });
  const end = (e: PointerEvent): void => { if (drag && e.pointerId === drag.id) { drag = null; persist(); } };
  grip.addEventListener('pointerup', end);
  grip.addEventListener('pointercancel', end);
  grip.addEventListener('dblclick', (e) => { e.preventDefault(); apply(1); persist(); });
}
