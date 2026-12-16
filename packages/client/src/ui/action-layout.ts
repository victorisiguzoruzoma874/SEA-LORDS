// Player-placed on-land buttons (Settings → On-land buttons → Arrange). Every button of the on-foot kit (Fight, Guard, Sheathe, Swap, Gear, Jump, Run, …)
// can be dragged anywhere on screen. A moved button leaves its toolbar / touch stack and is drawn in this layer at its saved spot (its centre, as fractions of the
// viewport, so it survives a resize or a rotation); the rest stay where they were. Both renderers (ui/hud.ts for keyboard screens, world/touch.ts for touch controls)
// call begin() / place() / end() while they build their context buttons, so the same saved layout works with and without touch controls.
// The pure parts (sanitize, defaults, clamp) are unit-tested in action-layout.test.ts; the DOM part is below.
import type { Store } from '../state/store';

/** Centre as viewport fractions; `s` = size multiplier, `o` = opacity (both optional, default 1). */
export interface ActionPos { x: number; y: number; s?: number; o?: number }
export const ACTION_SIZE = { min: 0.6, max: 1.8 };
export const ACTION_OPACITY = { min: 0.3, max: 1 };
const clampTo = (v: unknown, r: { min: number; max: number }): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && Math.abs(v - 1) > 0.005 ? Math.min(r.max, Math.max(r.min, v)) : undefined;
export type ActionLayoutPrefs = Record<string, ActionPos>;

/** The on-land buttons the player can place (context-action ids, see world/combat-install.ts, world/jump.ts, world/onfoot.ts). */
export const LAND_BUTTONS: readonly { id: string; label: string }[] = [
  { id: 'combat-attack', label: 'Fight' }, { id: 'combat-guard', label: 'Guard' }, { id: 'combat-sheathe', label: 'Sheathe' },
  { id: 'combat-swap', label: 'Swap' }, { id: 'combat-equipment', label: 'Gear' },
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
    const { x, y, s, o } = p as Record<string, unknown>;
    if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)) {
      const e: ActionPos = { x: clampFrac(x), y: clampFrac(y) };
      const ss = clampTo(s, ACTION_SIZE), oo = clampTo(o, ACTION_OPACITY);
      if (ss !== undefined) e.s = ss;
      if (oo !== undefined) e.o = oo;
      out[id] = e;
    }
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
  /** True while the touch Customize screen shows the on-land buttons as draggable circles (world/touch.ts). */
  private embedded = false;
  /** Called when arranging starts / ends (the world hides its own buttons meanwhile). */
  onEditing: (on: boolean) => void = () => {};

  bind(store: Store): void { this.store = store; }
  get prefs(): ActionLayoutPrefs { return this.store?.settings.actionLayout ?? {}; }
  /** Changes whenever the layout does: renderers fold it into their rebuild key. */
  sig(): string { const st = this.store?.settings; return this.editing || this.embedded ? 'edit' : JSON.stringify(this.prefs) + (st ? `|${st.touchScale}|${st.touchOpacity}` : ''); }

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
    if (!pos || this.editing || this.embedded) return false;
    const key = `${src}:${id}`;
    this.wraps.get(key)?.remove();
    const wrap = document.createElement('div');
    wrap.className = 'ctxa al-wrap';
    wrap.style.cssText = `position:absolute;left:${(pos.x * 100).toFixed(2)}%;top:${(pos.y * 100).toFixed(2)}%;transform:translate(-50%,-50%);display:block;pointer-events:none;`;
    btn.style.pointerEvents = 'auto'; btn.style.position = 'relative';
    // this button's own size / opacity, times the touch-wide sliders (Settings → Button layout) on touch controls
    const st = this.store?.settings, k = src === 'touch' && st ? st.touchScale : 1, a = src === 'touch' && st ? st.touchOpacity : 1;
    if ((pos.s ?? 1) * k !== 1) wrap.style.scale = String((pos.s ?? 1) * k);
    if ((pos.o ?? 1) * a !== 1) wrap.style.opacity = String((pos.o ?? 1) * a);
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

  /** Show / hide the circles inside another editor (the touch Customize screen, which owns the dim layer and the Done button). */
  embed(parent: HTMLElement | null): void {
    if (parent && !this.embedded) {
      this.embedded = true;
      for (const l of this.layers.values()) l.hidden = true;
      this.embedRoot = document.createElement('div');
      this.embedRoot.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
      parent.append(this.embedRoot);
      this.addGhosts(this.embedRoot);
      this.embedRoot.querySelectorAll<HTMLElement>('[data-al]').forEach((g) => { g.style.pointerEvents = 'auto'; });
    } else if (!parent && this.embedded) {
      this.embedded = false; this.embedRoot?.remove(); this.embedRoot = null; this.panel = null; this.ghosts.clear(); this.drag = null;
      for (const l of this.layers.values()) l.hidden = false;
    }
  }
  private embedRoot: HTMLElement | null = null;

  private openEditor(): void {
    const root = document.createElement('div');
    root.className = 'al-edit';
    root.style.cssText = 'position:fixed;inset:0;z-index:70;background:rgba(5,12,20,.55);touch-action:none;overscroll-behavior:none;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;';
    root.addEventListener('contextmenu', (e) => e.preventDefault());
    const bar = document.createElement('div');
    bar.style.cssText = 'position:absolute;top:max(10px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;gap:8px;align-items:center;max-width:calc(100vw - 24px);padding:8px 12px;border-radius:12px;background:#07121ee6;border:1px solid #ecc96e8c;color:#f3e6c6;font:600 13px system-ui,sans-serif;';
    const msg = document.createElement('span'); msg.textContent = 'Drag each button where you want it'; msg.style.flex = '1 1 100%'; msg.style.textAlign = 'center';
    const mk = (t: string, f: () => void) => { const b = document.createElement('button'); b.textContent = t; b.style.cssText = 'min-height:44px;padding:6px 16px;border-radius:8px;border:1px solid #ecc96e8c;background:#1c3346;color:#f3e6c6;font:600 13px system-ui;cursor:pointer;'; b.addEventListener('click', f); return b; };
    bar.append(msg, mk('Reset', () => this.reset()), mk('Done', () => this.setEditing(false)));
    root.append(bar);
    this.addGhosts(root);
    window.addEventListener('keydown', this.onKey, true);
    document.body.append(root); this.edit = root;
  }
  /** The draggable circles, one per on-land button, appended to `parent`. */
  private addGhosts(parent: HTMLElement): void {
    LAND_BUTTONS.forEach((b, i) => {
      const g = document.createElement('div');
      g.textContent = b.label; g.dataset.al = b.id;
      g.style.cssText = 'position:absolute;width:66px;height:66px;border-radius:50%;display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%);background:radial-gradient(circle at 40% 30%,rgba(190,60,50,.97),rgba(90,18,16,.97));color:#fff;font:700 11px system-ui;border:2px solid rgba(255,255,255,.6);cursor:grab;touch-action:none;user-select:none;';
      g.addEventListener('pointerdown', (e) => { e.preventDefault(); this.select(b.id); g.setPointerCapture(e.pointerId); const r = g.getBoundingClientRect(); this.drag = { id: b.id, dx: e.clientX - (r.left + r.width / 2), dy: e.clientY - (r.top + r.height / 2) }; g.style.cursor = 'grabbing'; g.style.outline = '2px solid #fff'; });
      g.addEventListener('pointermove', (e) => { if (this.drag?.id !== b.id) return; this.moveGhost(g, clampFrac((e.clientX - this.drag.dx) / innerWidth), clampFrac((e.clientY - this.drag.dy) / innerHeight)); });
      const up = (e: PointerEvent) => {
        if (this.drag?.id !== b.id) return;
        const x = clampFrac((e.clientX - this.drag.dx) / innerWidth), y = clampFrac((e.clientY - this.drag.dy) / innerHeight);
        this.drag = null; g.style.cursor = 'grab'; this.styleGhost(b.id);
        this.save({ ...this.prefs, [b.id]: { ...this.prefs[b.id], x, y } });
      };
      g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
      this.ghosts.set(b.id, g); parent.append(g);
      const p = this.prefs[b.id] ?? defaultSpot(i); this.moveGhost(g, p.x, p.y); this.styleGhost(b.id);
    });
    this.addPanel(parent);
    this.select(this.selected);
  }
  private selected = LAND_BUTTONS[0]!.id;
  private panel: { root: HTMLElement; name: HTMLElement; size: HTMLInputElement; sizeV: HTMLElement; op: HTMLInputElement; opV: HTMLElement } | null = null;

  /** Ghost look = the button's saved size and opacity (never fainter than 40 % so it can still be found). */
  private styleGhost(id: string): void {
    const g = this.ghosts.get(id), p = this.prefs[id];
    if (!g) return;
    g.style.scale = String(p?.s ?? 1);
    g.style.opacity = String(Math.max(0.4, p?.o ?? 1));
    g.style.outline = id === this.selected ? '2px solid #f6d77e' : '';
  }
  private select(id: string): void {
    this.selected = id;
    for (const b of LAND_BUTTONS) this.styleGhost(b.id);
    const pn = this.panel; if (!pn) return;
    const p = this.prefs[id];
    pn.name.textContent = LAND_BUTTONS.find((b) => b.id === id)?.label ?? '';
    pn.size.value = String(p?.s ?? 1); pn.sizeV.textContent = `${Math.round((p?.s ?? 1) * 100)}%`;
    pn.op.value = String(p?.o ?? 1); pn.opV.textContent = `${Math.round((p?.o ?? 1) * 100)}%`;
  }
  /** Size / opacity of the selected button (tap a circle to select it). */
  private setLook(key: 's' | 'o', v: number): void {
    const id = this.selected, i = LAND_BUTTONS.findIndex((b) => b.id === id);
    const cur = this.prefs[id] ?? defaultSpot(i);
    const next: ActionPos = { ...cur, [key]: v };
    this.save(sanitizeActionLayout({ ...this.prefs, [id]: next })); // 100 % drops the key again
    this.select(id);
  }
  private addPanel(parent: HTMLElement): void {
    const root = document.createElement('div');
    root.style.cssText = 'position:absolute;left:50%;bottom:max(12px,env(safe-area-inset-bottom));transform:translateX(-50%);display:flex;flex-wrap:wrap;justify-content:center;align-items:center;gap:6px 14px;max-width:calc(100vw - 24px);padding:8px 14px;border-radius:12px;background:#07121eee;border:1px solid #ecc96e8c;color:#f3e6c6;font:600 13px system-ui,sans-serif;pointer-events:auto;touch-action:none;z-index:3;';
    const name = document.createElement('b'); name.style.cssText = 'color:#f6d77e;min-width:64px;';
    const row = (label: string, r: { min: number; max: number }, key: 's' | 'o') => {
      const w = document.createElement('label'); w.style.cssText = 'display:inline-flex;align-items:center;gap:6px;white-space:nowrap;';
      const inp = document.createElement('input'); inp.type = 'range'; inp.min = String(r.min); inp.max = String(r.max); inp.step = '0.05'; inp.style.cssText = 'width:120px;height:44px;margin:0;accent-color:#e7b94c;';
      const val = document.createElement('span'); val.style.cssText = 'min-width:3.2em;font-variant-numeric:tabular-nums;color:#fff;';
      inp.addEventListener('input', () => this.setLook(key, Number(inp.value)));
      w.append(label, inp, val); root.append(w); return { inp, val };
    };
    root.append(name);
    const a = row('Size', ACTION_SIZE, 's'), o = row('Opacity', ACTION_OPACITY, 'o');
    parent.append(root);
    this.panel = { root, name, size: a.inp, sizeV: a.val, op: o.inp, opV: o.val };
  }
  private moveGhost(g: HTMLElement, x: number, y: number): void { g.style.left = `${x * 100}%`; g.style.top = `${y * 100}%`; }
  private refreshGhosts(): void { LAND_BUTTONS.forEach((b, i) => { const g = this.ghosts.get(b.id); if (g) { const p = this.prefs[b.id] ?? defaultSpot(i); this.moveGhost(g, p.x, p.y); this.styleGhost(b.id); } }); this.select(this.selected); }
  private onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); this.setEditing(false); } };
  private closeEditor(): void {
    window.removeEventListener('keydown', this.onKey, true);
    this.edit?.remove(); this.edit = null; this.panel = null; this.ghosts.clear(); this.drag = null;
  }
}

export const actionLayer = new ActionLayer();
