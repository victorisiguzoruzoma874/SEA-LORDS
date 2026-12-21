// Graphics quality (W4). AHOY has ONE visual profile: 'high'. There is no player-facing selector and no saved
// preference; the QualityPreset table below is the single place that holds the render budgets (shadow size, ocean
// grid, particle caps, ...). Lower tiers are kept only as internal inputs for per-system detail functions and tests;
// QualityManager never selects them at runtime.
// Smoothness on weaker devices comes from an adaptive *resolution* scale (never a lower look): if the frame rate stays
// below SCALE_DOWN_FPS for a few seconds the render pixel ratio is trimmed in small steps (floor MIN_SCALE), and it
// recovers when there is headroom. Shadows, lighting, water, foliage and textures are untouched.
// Phones and tablets (platform/device.ts) get their own pixel-ratio ceiling (TOUCH_PIXEL_RATIO) to bound fill cost.
import { deviceClass, type DeviceClass } from '../platform/device';
import type { Quality, Store } from '../state/store';

export interface QualityPreset {
  /** Upper bound for renderer pixel ratio. */
  pixelRatio: number;
  /** Local sunlight shadow resolution; zero disables the extra render pass. */
  shadowSize: number;
  /** Ocean grid segments per side (one draw call; vertex count ~ segments²). */
  oceanSegments: number;
  /** Ocean fragment extras: sun glint + crest foam. */
  oceanDetail: boolean;
  /** Soft caps on live particles in the two pools (normal, additive). */
  particles: number;
  glowParticles: number;
  /** Multiplier for ambient emitter rates (wakes, trails, sabotage smoke). */
  emitScale: number;
  /** Label visibility distance multiplier and max simultaneously shown labels. */
  labelDist: number;
  maxLabels: number;
}

/**
 * FAIRNESS RULE: graphics quality changes only HOW the world is drawn (resolution, shadows, ocean mesh, shading
 * extras, anti-aliasing, post-processing, mesh detail), never WHAT is in it. Every level gets the same villagers,
 * animals, trees, props, sea life, weather, crew figures, name labels and effects (smoke can hide a ship, labels
 * identify one), so a player on low is never shown less of the game than a player on high.
 */
export const QUALITY_PRESETS: Record<Quality, QualityPreset> = {
  low: { shadowSize: 0, pixelRatio: 1, oceanSegments: 72, oceanDetail: false, particles: 3000, glowParticles: 900, emitScale: 1, labelDist: 1, maxLabels: 60 },
  medium: { shadowSize: 1024, pixelRatio: 1.5, oceanSegments: 110, oceanDetail: true, particles: 3000, glowParticles: 900, emitScale: 1, labelDist: 1, maxLabels: 60 },
  high: { shadowSize: 2048, pixelRatio: 2, oceanSegments: 150, oceanDetail: true, particles: 3000, glowParticles: 900, emitScale: 1, labelDist: 1, maxLabels: 60 },
};

/**
 * Render pixel-ratio ceilings for coarse-pointer devices (the final ratio is still min(this, devicePixelRatio)).
 * Phones/tablets have 2-3x screens; 1.0 looks soft there, full DPR is far too much fill for mobile GPUs.
 */
export const TOUCH_PIXEL_RATIO: Record<Exclude<DeviceClass, 'desktop'>, Record<Quality, number>> = {
  phone: { low: 1.25, medium: 1.5, high: 2 },
  tablet: { low: 1.0, medium: 1.25, high: 1.25 },
};

/** The preset for a level on a device class (desktop: QUALITY_PRESETS unchanged). */
export function presetFor(q: Quality, device: DeviceClass): QualityPreset {
  const base = QUALITY_PRESETS[q];
  // Touch GPUs: a smaller sun-shadow map as well (the shadow pass re-draws every caster; 1024 still reads well at tablet sizes).
  return device === 'desktop' ? base : { ...base, pixelRatio: TOUCH_PIXEL_RATIO[device][q], shadowSize: Math.min(base.shadowSize, 1024) };
}

/** Anisotropic filtering for the big surface textures (ground, ocean, grass, trees, fences): 8x on desktops, 4x on touch devices. three.js clamps it to what the GPU supports. */
export const ANISOTROPY = deviceClass() === 'desktop' ? 8 : 4;

/** The one visual profile. */
export const FIXED_QUALITY: Quality = 'high';

/**
 * Ceiling on the render pixel ratio (performance phase 5). A 2x laptop screen at ratio 2 renders 4x the pixels of a 1x one; 1.5 renders 2.25x and
 * looks nearly identical with SMAA. The High preset itself is unchanged (pixelRatio 2); this only caps what the device gets. Override with
 * `?pr=2` (or localStorage `ahoy.maxPixelRatio`) to try the full ratio; values are kept within [1, 3].
 */
export const DEFAULT_MAX_PIXEL_RATIO = 1.5;
export function configuredMaxPixelRatio(): number {
  try {
    const q = new URLSearchParams(location.search).get('pr') ?? localStorage.getItem('ahoy.maxPixelRatio');
    const v = q == null ? NaN : Number(q);
    if (Number.isFinite(v) && v > 0) return Math.max(1, Math.min(3, v));
  } catch { /* no window / storage: the default */ }
  return DEFAULT_MAX_PIXEL_RATIO;
}
/**
 * The renderer pixel ratio: the preset's ratio, capped by the ceiling and by the screen's own ratio, then trimmed by the adaptive scale. The scale
 * multiplies the capped ratio (it used to multiply the preset's, so on screens at ratio 1 to 1.5 trimming did nothing until it passed the gap).
 */
export function pixelRatioFor(presetRatio: number, deviceRatio: number, scale: number, maxRatio: number = DEFAULT_MAX_PIXEL_RATIO): number {
  const base = Math.min(presetRatio, maxRatio, Math.max(1, deviceRatio));
  // A scale above 1 (the headroom boost) may carry the ratio up to the preset's own ratio and the screen's, never past either.
  return Math.max(0.5, Math.min(base * scale, Math.min(presetRatio, Math.max(1, deviceRatio))));
}
/** The scale at which the ratio reaches the preset's (and the screen's) own ratio: 1 when the ceiling is not what limits it (1x screens, touch devices). */
export function boostCeiling(presetRatio: number, deviceRatio: number, maxRatio: number = DEFAULT_MAX_PIXEL_RATIO): number {
  const base = Math.min(presetRatio, maxRatio, Math.max(1, deviceRatio));
  return Math.max(1, Math.min(presetRatio, Math.max(1, deviceRatio)) / base);
}

/**
 * FIGHT MODE (ship-to-ship boarding fight, rules/boardfight.ts): a lean profile for as long as you are boarding an enemy ship. It only touches values that
 * can change at runtime WITHOUT rebuilding, recompiling or reallocating anything: the particle budgets, the ambient emitter rate and the label caps. The render
 * resolution is left alone too (FIGHT_SCALE = 1): any change of it resizes the canvas and reallocates every post-processing target, which is a hitch of its own;
 * the adaptive scaler still trims it if the frame rate really drops. Set FIGHT_SCALE below 1 to trade resolution for speed during a fight (one resize per switch). Shadows, the ocean mesh and its shader defines, island
 * and prop detail and the post-processing stack stay exactly as they are (changing any of them disposes and rebuilds the world or recompiles every lit program: the
 * entry / exit hitch the performance diagnosis measured), so the look does not change either. See structuralDelta().
 */
export const FIGHT_SCALE = 1;
export const FIGHT_PRESET: Pick<QualityPreset, 'particles' | 'glowParticles' | 'emitScale' | 'labelDist' | 'maxLabels'> = { particles: 1200, glowParticles: 400, emitScale: 0.6, labelDist: 0.8, maxLabels: 24 };

/** The settings whose change costs a rebuild / reallocation / recompile (see QualityManager.onChange's listener in world/index.ts). */
export interface StructuralSettings { shadowSize: number; oceanSegments: number; oceanDetail: boolean; quality: Quality }
export const structuralOf = (p: QualityPreset, quality: Quality): StructuralSettings => ({ shadowSize: p.shadowSize, oceanSegments: p.oceanSegments, oceanDetail: p.oceanDetail, quality });
/** Which expensive systems a switch to `next` has to touch. `null` previous = first application (everything). Pure: the world applies exactly what this says. */
export function structuralDelta(prev: StructuralSettings | null, next: StructuralSettings): { shadow: boolean; ocean: boolean; islands: boolean } {
  return {
    shadow: !prev || prev.shadowSize !== next.shadowSize,
    ocean: !prev || prev.oceanSegments !== next.oceanSegments || prev.oceanDetail !== next.oceanDetail,
    islands: !prev || prev.quality !== next.quality,
  };
}

/** One fight-mode switch as the frame loop saw it (raw frame times, including stalls the FPS scaler ignores). */
export interface TransitionStat { on: boolean; frames: number; maxFrameMs: number; totalMs: number }
/** Seconds of frames recorded after a switch. */
export const TRANSITION_WINDOW_SEC = 4;

const SCALE_DOWN_FPS = 42;   // every device (PC, Mac, iPad) trims down to MIN_SCALE when it cannot hold this
const SCALE_UP_FPS = 56;
const WINDOW_SEC = 4;
/** Floor of the adaptive resolution scale; `?minscale=0.6` lowers it for a weak GPU. */
const MIN_SCALE = (() => { try { const v = Number(new URLSearchParams(location.search).get('minscale')); return Number.isFinite(v) && v >= 0.5 && v <= 1 ? v : 0.6; } catch { return 0.6; } })();
const SCALE_STEP = 0.05;
/** Ignore the first seconds after load and after each scale change (shader compiles, buffer reallocation). */
const WARMUP_SEC = 3;

/** Headroom boost (the scale above 1): needs the frame rate to hold at the display's rate over a whole window, then climbs one step at a time. */
const BOOST_UP_FPS = 58;
/** A boost step that drops the frame rate below this is undone, and the boost waits (doubling each time) before trying again. */
const BOOST_DROP_FPS = 54;
const BOOST_WAIT_SEC = 60;
const BOOST_WAIT_MAX_SEC = 600;
/** The headroom boost (render above the capped ratio when frames are to spare) is OFF by default: on a Retina laptop it pushed 1.8x the pixels, dipped, and cycled
 *  (a ~7 s lag each time, plus a full re-allocation of every post target per step). Opt in with `?boost=1` or `window.__ahoyBoost`; `?boost=0` / `__ahoyNoBoost` force it off. */
function boostDisabled(): boolean {
  let w: { __ahoyNoBoost?: boolean; __ahoyBoost?: boolean } = {};
  try { w = window as unknown as typeof w; } catch { /* no window */ }
  if (w.__ahoyNoBoost) return true;
  let q: string | null = null;
  try { q = new URLSearchParams(location.search).get('boost'); } catch { /* no location */ }
  if (q === '0') return true;
  return q !== '1' && !w.__ahoyBoost;
}
function deviceRatioNow(): number { try { return window.devicePixelRatio || 1; } catch { return 1; } }

/** Harness / debugging escape hatch: `?autoquality=0` or `window.__ahoyNoAutoQuality = true` keeps the scale at 1. */
function autoScaleDisabled(): boolean {
  try {
    if ((window as unknown as { __ahoyNoAutoQuality?: boolean }).__ahoyNoAutoQuality) return true;
    return new URLSearchParams(location.search).get('autoquality') === '0';
  } catch { return false; }
}

export class QualityManager {
  private scale = 1;
  private scaleListeners: (() => void)[] = [];
  private tierListeners: ((tier: number) => void)[] = [];
  private tier = 0;
  readonly maxPixelRatio = configuredMaxPixelRatio();
  private listeners: ((p: QualityPreset, q: Quality) => void)[] = [];
  private warm = WARMUP_SEC;
  private window: number[] = [];
  private clock = 0;
  private boostBlockedUntil = 0;
  private boostWait = BOOST_WAIT_SEC;
  private windowSum = 0;
  private readonly device: DeviceClass = deviceClass();
  private readonly presetValue: QualityPreset = presetFor(FIXED_QUALITY, this.device);

  // `store` is kept so callers stay unchanged; quality no longer comes from settings.
  constructor(_store?: Store) {}

  private fight = false;
  private readonly fightPresetValue: QualityPreset = { ...this.presetValue, ...FIGHT_PRESET };
  /** Always the one visual profile: fight mode never changes the detail level (that would rebuild every island). */
  get quality(): Quality { return FIXED_QUALITY; }
  get preset(): QualityPreset { return this.fight ? this.fightPresetValue : this.presetValue; }
  /** True while the lean boarding-fight profile is on. */
  get fightMode(): boolean { return this.fight; }
  /** Switch the lean profile on or off (cheap to call every frame: it only acts on a change). */
  setFightMode(on: boolean): void {
    if (on === this.fight) return;
    this.fight = on;
    this.tr = { on, left: TRANSITION_WINDOW_SEC, frames: 0, maxMs: 0, totalMs: 0 };
    const ratioBefore = this.pixelRatioWith(!on, deviceRatioNow());
    for (const l of this.listeners) l(this.preset, this.quality);
    // The canvas is resized (every render target reallocated) only if the resolution really changes.
    if (this.pixelRatioWith(on, deviceRatioNow()) !== ratioBefore) for (const l of this.scaleListeners) l();
    // The resolution changed, so the FPS window restarts (a mix of two resolutions says nothing); the stall itself is NOT lost: the transition probe in sample() records it.
    this.resetMeasure();
  }
  private tr: { on: boolean; left: number; frames: number; maxMs: number; totalMs: number } | null = null;
  /** The last few fight-mode switches with their worst raw frame time (kept for diagnostics and tests; the FPS scaler never sees stalls). */
  readonly transitions: TransitionStat[] = [];
  /** Render-resolution multiplier in [MIN_SCALE, boostCeiling] applied on top of the capped pixel ratio: below 1 trims, above 1 is the headroom boost. */
  get resolutionScale(): number { return this.scale; }
  /** The renderer pixel ratio for this device right now (see pixelRatioFor). */
  pixelRatio(deviceRatio: number): number { return this.pixelRatioWith(this.fight, deviceRatio); }
  private pixelRatioWith(fight: boolean, deviceRatio: number): number { return pixelRatioFor(this.presetValue.pixelRatio, deviceRatio, fight ? Math.min(this.scale, FIGHT_SCALE) : this.scale, this.maxPixelRatio); }
  /** 0 = the preset's shadow map; 1 = half the resolution per side, used only while the frame rate stays low at the lowest resolution scale. */
  get shadowTier(): number { return this.tier; }
  onShadowTier(fn: (tier: number) => void): void { this.tierListeners.push(fn); }
  private setTier(t: number): void { if (t === this.tier) return; this.tier = t; for (const l of this.tierListeners) l(t); this.resetMeasure(); }

  onChange(fn: (p: QualityPreset, q: Quality) => void): void { this.listeners.push(fn); fn(this.preset, FIXED_QUALITY); }
  /** Fires only when the adaptive resolution scale changes (cheap: callers just resize the renderer). */
  onResolutionChange(fn: () => void): void { this.scaleListeners.push(fn); }

  /** Only on the default ceiling (an explicit `?pr=` is the player's own choice) and unless switched off. */
  private boostAllowed(): boolean { return this.maxPixelRatio === DEFAULT_MAX_PIXEL_RATIO && !boostDisabled(); }

  private probe(rawDt: number): void {
    const t = this.tr!;
    t.frames++; t.totalMs += rawDt * 1000; t.maxMs = Math.max(t.maxMs, rawDt * 1000); t.left -= rawDt;
    if (t.left > 0) return;
    this.transitions.push({ on: t.on, frames: t.frames, maxFrameMs: Math.round(t.maxMs), totalMs: Math.round(t.totalMs) });
    if (this.transitions.length > 8) this.transitions.shift();
    this.tr = null;
  }

  private resetMeasure(): void { this.warm = WARMUP_SEC; this.window.length = 0; this.windowSum = 0; }

  private setScale(v: number): void {
    this.scale = Math.round(v * 100) / 100;
    for (const l of this.scaleListeners) l();
    this.resetMeasure();
  }

  /** Feed one raw (unclamped) frame delta in seconds. */
  sample(rawDt: number): void {
    if (this.tr && !document.hidden && rawDt > 0) this.probe(rawDt);   // before the stall filter below: a transition hitch is exactly what this must see
    if (document.hidden || rawDt <= 0 || rawDt > 0.25) return; // tab switches, stalls, breakpoints
    this.clock += rawDt;
    if (this.warm > 0) { this.warm -= rawDt; return; }
    this.window.push(rawDt);
    this.windowSum += rawDt;
    while (this.windowSum > WINDOW_SEC && this.window.length > 1) this.windowSum -= this.window.shift()!;
    if (this.windowSum < WINDOW_SEC * 0.98) return;
    if (autoScaleDisabled()) { this.resetMeasure(); return; }
    const fps = this.window.length / this.windowSum;
    // Down: resolution first (gradual), then the shadow map as a last resort. Up: the shadow map comes back first, then resolution.
    if (this.scale > 1 && fps < BOOST_DROP_FPS) {
      // The last boost step cost frames: take it back and leave the boost alone for a while.
      this.setScale(Math.max(1, this.scale - SCALE_STEP));
      this.boostBlockedUntil = this.clock + this.boostWait; this.boostWait = Math.min(BOOST_WAIT_MAX_SEC, this.boostWait * 2);
    } else if (fps < SCALE_DOWN_FPS && this.scale > MIN_SCALE) this.setScale(Math.max(MIN_SCALE, this.scale - SCALE_STEP));
    else if (fps < SCALE_DOWN_FPS && this.tier === 0 && this.preset.shadowSize >= 2048) this.setTier(1);
    else if (fps > SCALE_UP_FPS && this.tier > 0) this.setTier(0);
    else if (fps > SCALE_UP_FPS && this.scale < 1) this.setScale(Math.min(1, this.scale + SCALE_STEP));
    else if (fps > BOOST_UP_FPS && this.tier === 0 && this.scale >= 1 && this.clock >= this.boostBlockedUntil && this.boostAllowed()) {
      const top = boostCeiling(this.preset.pixelRatio, deviceRatioNow(), this.maxPixelRatio);
      if (this.scale < top - 0.006) this.setScale(Math.min(top, this.scale + SCALE_STEP)); else this.resetMeasure();
    } else this.resetMeasure();
  }
}
