// Player-placed on-land buttons (Settings → On-land buttons → Arrange). Every button of the on-foot kit (Fight, Guard, Sheathe, Reload, Swap, Gear, Jump, Run, …)
// can be dragged anywhere on screen. A moved button leaves its toolbar / touch stack and is drawn in this layer at its saved spot (its centre, as fractions of the
// viewport, so it survives a resize or a rotation); the rest stay where they were. Both renderers (ui/hud.ts for keyboard screens, world/touch.ts for touch controls)
// call begin() / place() / end() while they build their context buttons, so the same saved layout works with and without touch controls.
// The pure parts (sanitize, defaults, clamp) are unit-tested in action-layout.test.ts; the DOM part is below.
import type { Store } from '../state/store';

export interface ActionPos { x: number; y: number }
export type ActionLayoutPrefs = Record<string, ActionPos>;

/** The on-land buttons the player can place (context-action ids, see world/combat-install.ts, world/jump.ts, world/onfoot.ts). */
export const LAND_BUTTONS: readonly { id: string; label: string }[] = [
  { id: 'combat-attack', label: 'Fight' }, { id: 'combat-guard', label: 'Guard' }, { id: 'combat-sheathe', label: 'Sheathe' },
  { id: 'combat-reload', label: 'Reload' }, { id: 'combat-swap', label: 'Swap' }, { id: 'combat-equipment', label: 'Gear' },
  { id: 'jump', label: 'Jump' }, { id: 'land:run', label: 'Run' },
];
const IDS = new Set(LAND_BUTTONS.map((b) => b.id));
const MARGIN = 0.04;
export const clampFrac = (v: number): number => Math.min(1 - MARGIN, Math.max(MARGIN, v));

/** Where an unplaced button sits while arranging: a column down the right edge (the thumb side). */
export function defaultSpot(index: number): ActionPos { return { x: 0.9, y: Math.min(0.9, 0.22 + index * 0.1) }; }

export function sanitizeActionLayout(raw: unknown): ActionLayoutPrefs {
  const out: ActionLayoutPrefs = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, p] of Object.entries(raw as Record<string, unknown>)) {
    if (!IDS.has(id) || !p || typeof p !== 'object') continue;
    const { x, y } = p as Record<string, unknown>;
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) out[id] = { x: clampFrac(x), y: clampFrac(y) };
  }
  return out;
}
export const isDefaultActionLayout = (p: ActionLayoutPrefs): boolean => Object.keys(p).length === 0;

type Src = 'hud' | 'touch';

class ActionLayer {
  private store: Store | null = null;
  private layers = new Map<Src, HTMLElement>();
  private seen = new Map<Src, Set<string>>();
  private wraps = new Map<string, HTMLElement>();
  private edit: HTMLElement | null = null;
  private ghosts = new Map<string, HTMLElement>();
  private drag: { id: string; dx: number; dy: number } | null = null;
  editing = false;
  /** Called when arranging starts / ends (the world hides its own buttons meanwhile). */
  onEditing: (on: boolean) => void = () => {};

  bind(store: Store): void { this.store = store; }
  get prefs(): ActionLayoutPrefs { return this.store?.settings.actionLayout ?? {}; }
  /** Changes whenever the layout does: renderers fold it into their rebuild key. */
  sig(): string { return this.editing ? 'edit' : JSON.stringify(this.prefs); }

  private layer(src: Src): HTMLElement {
    let l = this.layers.get(src);
    if (!l) {
      l = document.createElement('div');
      // touch buttons are styled under `.ahoy-touch .ctxa .btn`, keyboard ones under `.ahoy-ui`: the layer carries the same ancestor classes.
      l.className = src === 'touch' ? 'ahoy-touch on al-layer' : 'ahoy-ui al-layer';
      l.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:' + (src === 'touch' ? 6 : 31);
      document.body.append(l); this.layers.set(src, l);
    }
    return l;
  }

  /** Start a rebuild of one renderer's context buttons. */
  begin(src: Src): void { this.seen.set(src, new Set()); }
  /** Offer a freshly built button. Returns true when it was taken into the layer (the renderer must not append it to its own toolbar). */
  place(src: Src, id: string, btn: HTMLElement): boolean {
    const pos = this.prefs[id];
    if (!pos || this.editing) return false;
    const key = `${src}:${id}`;
    this.wraps.get(key)?.remove();
    const wrap = document.createElement('div');
    wrap.className = 'ctxa al-wrap';
    wrap.style.cssText = `position:absolute;left:${(pos.x * 100).toFixed(2)}%;top:${(pos.y * 100).toFixed(2)}%;transform:translate(-50%,-50%);display:block;pointer-events:none;`;
    btn.style.pointerEvents = 'auto'; btn.style.position = 'relative';
    wrap.append(btn); this.layer(src).append(wrap); this.wraps.set(key, wrap);
    this.seen.get(src)?.add(key);
    return true;
  }
  /** Finish a rebuild: moved buttons that were not offered again (no longer visible) go away. */
  end(src: Src): void {
    const seen = this.seen.get(src) ?? new Set();
    for (const [key, w] of [...this.wraps]) if (key.startsWith(src + ':') && !seen.has(key)) { w.remove(); this.wraps.delete(key); }
  }

  save(next: ActionLayoutPrefs): void { this.store?.updateSettings({ actionLayout: next }); }
  reset(): void { this.save({}); this.refreshGhosts(); }

  setEditing(on: boolean): void {
    if (on === this.editing) return;
    this.editing = on;
    for (const l of this.layers.values()) l.hidden = on;
    if (on) this.openEditor(); else this.closeEditor();
    this.onEditing(on);
  }

  private openEditor(): void {
    const root = document.createElement('div');
    root.className = 'al-edit';
    root.style.cssText = 'position:fixed;inset:0;z-index:70;background:rgba(5,12,20,.55);touch-action:none;';
    const bar = document.createElement('div');
    bar.style.cssText = 'position:absolute;top:10px;left:50%;transform:translateX(-50%);display:flex;gap:8px;align-items:center;padding:8px 12px;border-radius:12px;background:#07121ee6;border:1px solid #ecc96e8c;color:#f3e6c6;font:600 13px system-ui,sans-serif;';
    const msg = document.createElement('span'); msg.textContent = 'Drag each on-land button where you want it';
    const mk = (t: string, f: () => void) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'padding:6px 12px;border-radius:8px;border:1px solid #ecc96e8c;background:#1c3346;color:#f3e6c6;font:600 13px system-ui;cursor:pointer;'; b.addEventListener('click', f); return b; };
    bar.append(msg, mk('Reset', () => this.reset()), mk('Done', () => this.setEditing(false)));
    root.append(bar);
    LAND_BUTTONS.forEach((b, i) => {
      const g = document.createElement('div');
      g.textContent = b.label; g.dataset.al = b.id;
      g.style.cssText = 'position:absolute;width:66px;height:66px;border-radius:50%;display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);background:radial-gradient(circle at 40% 30%,rgba(190,60,50,.97),rgba(90,18,16,.97));color:#fff;font:700 11px system-ui;border:2px solid rgba(255,255,255,.6);cursor:grab;touch-action:none;user-select:none;';
      g.addEventListener('pointerdown', (e) => { e.preventDefault(); g.setPointerCapture(e.pointerId); const r = g.getBoundingClientRect(); this.drag = { id: b.id, dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2) }; g.style.cursor = 'grabbing'; g.style.outline = '2px solid #fff'; });
      g.addEventListener('pointermove', (e) => { if (this.drag?.id !== b.id) return; this.moveGhost(g, clampFrac((e.clientX - this.drag.dx) / innerWidth), clampFrac((e.clientY - this.drag.dy) / innerHeight)); });
      const up = (e: PointerEvent) => {
        if (this.drag?.id !== b.id) return;
        const x = clampFrac((e.clientX - this.drag.dx) / innerWidth), y = clampFrac((e.clientY - this.drag.dy) / innerHeight);
        this.drag = null; g.style.cursor = 'grab'; g.style.outline = '';
        this.save({ ...this.prefs, [b.id]: { x, y } });
      };
      g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
      this.ghosts.set(b.id, g); root.append(g);
      const p = this.prefs[b.id] ?? defaultSpot(i); this.moveGhost(g, p.x, p.y);
    });
    window.addEventListener('keydown', this.onKey, true);
    document.body.append(root); this.edit = root;
  }
  private moveGhost(g: HTMLElement, x: number, y: number): void { g.style.left = `${x * 100}%`; g.style.top = `${y * 100}%`; }
  private refreshGhosts(): void { LAND_BUTTONS.forEach((b, i) => { const g = this.ghosts.get(b.id); if (g) { const p = this.prefs[b.id] ?? defaultSpot(i); this.moveGhost(g, p.x, p.y); } }); }
  private onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.setEditing(false); } };
  private closeEditor(): void {
    window.removeEventListener('keydown', this.onKey, true);
    this.edit?.remove(); this.edit = null; this.ghosts.clear(); this.drag = null;
  }
}

export const actionLayer = new ActionLayer();
