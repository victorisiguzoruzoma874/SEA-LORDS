// A hostile wolf of Turtle Cove drawn for the combat layer (EnemyViews): the same models and size multipliers as the pack of old (wolf.glb = the alpha and
// the leader, wolf-lesser.glb = the lesser wolf; wolf-plan.ts WOLF_SIZE) but driven by the SERVER's enemy (archetype wolf_lesser / wolf / wolf_boss,
// combat/enemies.ts WOLF_TUNING). It implements the slice of Character that EnemyViews uses, plus `drive()` (AI state + speed every frame) and
// `telegraph()` (attack id + wind-up seconds):
//   idle / return   the canine rig's clips for the ground speed (stand, walk, trot, gallop);   alert   a snarl (the roar clip) and the head up;
//   bite            the wind-up rears the head back and crouches on the hind legs; the strike snaps the body forward and down, a quick recoil after;
//   lunge           the wind-up crouches low and still; the strike is a spring: the body leaps in an arc (the server moves it) and lands on its forepaws;
//   stagger         a flinch (nose up, a shudder, a white flash);   dead   rolls onto its side and lies still.
// The boss wolf shakes the camera when it lands a lunge. The models load lazily; until then (and in tests with no fetch) the figure is an empty group.
import * as THREE from 'three';
import { beastStandIn } from './beast-stand-in';
import type { AiState } from '@ahoy/shared';
import type { Pose } from './characters';
import type { Quality } from '../state/store';
import { ClipCanineRig } from './canine-rig';
import { WOLF_SPECS, loadWolfAsset, wolfLoaderFor, type WolfAssetKind } from './wolves';
import { WOLF_SIZE, type WolfKind } from './wolf-plan';

export type WolfVariant = 'lesser' | 'alpha' | 'boss';
export interface WolfDrive { state: AiState; vel: number; groundY: number; attackId?: string; windup?: number }
export interface WolfFx { shake?: (amp: number, x: number, z: number) => void }
const STRIKE = { bite: 0.3, lunge: 0.45 } as const;
const RECOVER = { bite: 0.5, lunge: 0.7 } as const;
const smooth = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/** Procedural attack pose of a wolf `t` seconds after its telegraph (pure; unit tested): pitch (+ nose up), forward/up offsets in body sizes, crouch. */
export function wolfAttackPose(id: string, windup: number, t: number): { pitch: number; forward: number; up: number; crouch: number; phase: 'windup' | 'strike' | 'recover' | 'done' } {
  const kind: 'bite' | 'lunge' = id === 'lunge' ? 'lunge' : 'bite', S = STRIKE[kind], R = RECOVER[kind];
  if (t < windup) {
    const k = smooth(t / windup);
    return kind === 'bite' ? { pitch: 0.28 * k, forward: -0.12 * k, up: 0, crouch: 0.25 * k, phase: 'windup' } : { pitch: -0.1 * k, forward: -0.18 * k, up: 0, crouch: 0.6 * k, phase: 'windup' };
  }
  if (t < windup + S) {
    const k = (t - windup) / S;
    return kind === 'bite' ? { pitch: 0.28 - 0.7 * smooth(k * 1.6), forward: -0.12 + 0.6 * Math.sin(Math.min(1, k * 1.4) * Math.PI * 0.5), up: 0, crouch: 0.25 * (1 - k), phase: 'strike' }
      : { pitch: -0.1 + 0.5 * Math.sin(k * Math.PI) - 0.12 * k, forward: -0.18 + 0.2 * k, up: 0.75 * Math.sin(k * Math.PI), crouch: 0.2 + 0.4 * (1 - smooth(k)), phase: 'strike' };
  }
  if (t < windup + S + R) {
    const k = (t - windup - S) / R;
    return kind === 'bite' ? { pitch: -0.42 * (1 - smooth(k)), forward: 0.48 * (1 - smooth(k)), up: 0, crouch: 0, phase: 'recover' } : { pitch: -0.22 * (1 - smooth(k)), forward: 0.02 * (1 - smooth(k)), up: 0, crouch: 0.2 * (1 - smooth(k)), phase: 'recover' };
  }
  return { pitch: 0, forward: 0, up: 0, crouch: 0, phase: 'done' };
}

export class WolfFigure {
  readonly root = new THREE.Group();
  readonly height: number;
  readonly size: number;
  /** Shown until the model is built (and for good if it never loads), so the beast is never invisible. */
  private standIn: THREE.Object3D | null = null;
  rig: ClipCanineRig | null = null;
  private drive_: WolfDrive = { state: 'idle', vel: 0, groundY: 0 };
  private attack: { id: string; windup: number; t: number; shaken: boolean; shot: boolean } | null = null;
  private dying = -1; private flinch = 0; private flash = 0; private clock = 0; private disposed = false;
  private readonly mats: THREE.MeshStandardMaterial[] = [];
  private lit = 0; private litI = 0;
  /** Readouts for tests and debugging. */
  readonly look = { pitch: 0, forward: 0, up: 0, crouch: 0, roll: 0, phase: 'none' as string };

  constructor(readonly variant: WolfVariant, private seed = 0, private quality: Quality = 'medium', private fx: WolfFx = {}, assets?: WolfAssets) {
    this.size = WOLF_SIZE[variant === 'lesser' ? 'lesser' : variant === 'boss' ? 'boss' : 'alpha'] * (variant === 'boss' ? 1 : 0.92 + 0.16 * hash01(seed));
    this.height = 1.05 * this.size;
    this.root.name = `wolf-${variant}`;
    this.standIn = beastStandIn(0x6b6660, this.size * 1.4); this.root.add(this.standIn);
    void this.load(assets);
  }
  private async load(assets?: WolfAssets): Promise<void> {
    if (!assets && typeof window === 'undefined') return;
    let kind = (this.variant === 'lesser' ? 'lesser' : 'timber') as WolfAssetKind;   // the alpha (the big guards) and the boss are Timber Wolves; only the small lesser wolf keeps its own model
    let a = await (assets ? assets[kind] ?? null : loadWolfAsset(wolfLoaderFor(kind), kind));
    if (!a && kind !== 'alpha') { kind = 'alpha'; a = await (assets ? assets.alpha : loadWolfAsset()); }   // the lesser or the timber model failed: the scan wolf stands in
    if (this.disposed || !a) return;
    this.build(a, kind);
  }
  /** Attach the model (also called directly by tests). */
  build(a: WolfAssetLike, kind: WolfAssetKind = this.variant === 'lesser' ? 'lesser' : 'timber'): void {
    const rig = new ClipCanineRig(a.scene, a.clips, WOLF_SPECS[kind], this.quality === 'high', this.seed, 0.9 + hash01(this.seed + 5) * 0.2);
    rig.root.scale.setScalar(this.size);
    this.root.add(rig.root);
    rig.root.traverse(o => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m && (o as THREE.Mesh).isMesh && 'emissive' in m && !this.mats.includes(m)) this.mats.push(m); });
    this.rig = rig;
    if (this.standIn) { this.standIn.removeFromParent(); this.standIn = null; }
  }

  // ───────── the slice of Character that EnemyViews uses ─────────
  setWeapon(): void { /* no prop */ }
  /** 'fall' = death; 'stagger' = flinch; the other poses are driven by telegraph(). */
  play(pose: Pose, _sec = 0, _hold = false): void { if (pose === 'fall') { if (this.dying < 0) this.dying = 0; this.attack = null; } else if (pose === 'stagger' && this.dying < 0) { this.flinch = 0.5; this.attack = null; this.rig?.perform('recoil', 1.7); } }
  stopPlay(): void { this.dying = -1; this.attack = null; this.flinch = 0; }
  playing(): Pose | null { return this.dying >= 0 ? 'fall' : this.flinch > 0 ? 'stagger' : this.attack ? 'slash' : null; }
  setPose(): void { /* none */ }
  setFlash(v: number): void { this.flash = v; }
  drive(d: WolfDrive): void { this.drive_ = d; }
  telegraph(id: string, windup: number): void { if (this.dying < 0) this.attack = { id, windup: Math.max(0.15, windup), t: 0, shaken: false, shot: false }; }

  update(dt: number, _t: number): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt)); this.clock += dt;
    const d = this.drive_, sz = this.size;
    let pitch = 0, fwd = 0, up = 0, crouch = 0, roll = 0, howl = false, speed = d.vel, phase = 'none', guard = false;
    if (this.dying >= 0) {
      this.dying += dt; const k = smooth(this.dying / 0.8);
      roll = 1.5 * k; up = -0.12 * k; crouch = 0.3 * k; speed = 0; phase = 'dead';
    } else if (this.attack) {
      const a = this.attack; a.t += dt;
      const p = wolfAttackPose(a.id, a.windup, a.t); phase = p.phase;
      if (p.phase === 'done') this.attack = null;
      else {
        // The Timber Wolf has its own bite and pounce clips: they start so that the snap (bite, 0.95 s in) or the leap (jump, 0.35 s in) lands as the strike begins,
        // and carry the body, so the procedural lean and crouch below are only a third as strong (the forward surge still follows the server's strike).
        const clip = this.rig?.has(a.id === 'lunge' ? 'jump' : 'bite') ? (a.id === 'lunge' ? 'jump' as const : 'bite' as const) : null;
        if (clip && !a.shot) {
          const lead = clip === 'bite' ? 0.95 : 0.35, ts = clip === 'bite' ? 1 : 1.25, at = Math.max(0, a.windup - lead / ts);
          if (a.t >= at) { a.shot = true; this.rig!.perform(clip, ts); }
        }
        const k = clip ? 0.34 : 1;
        pitch = p.pitch * k; fwd = p.forward; up = p.up * k; crouch = p.crouch * k;
        if (p.phase === 'windup') speed = 0;
        if (p.phase === 'strike' && a.id === 'lunge' && this.variant === 'boss' && !a.shaken && a.t >= a.windup + STRIKE.lunge * 0.8) { a.shaken = true; this.fx.shake?.(0.5, this.root.position.x, this.root.position.z); }
      }
    } else if (this.flinch > 0) {
      this.flinch = Math.max(0, this.flinch - dt); const k = this.flinch / 0.5, own = this.rig?.has('recoil') ? 0.3 : 1;   // the Timber Wolf rears in its own flinch clip (started in play())
      pitch = 0.3 * Math.sin(k * Math.PI) * own; roll = Math.sin(this.clock * 50) * 0.06 * k * own; speed = 0; phase = 'stagger';
    } else if (d.state === 'alert') { howl = this.variant !== 'lesser'; speed = 0; pitch = 0.12; phase = 'alert'; }
    else if (d.state === 'attack') { speed = 0; guard = true; }   // waiting for the next swing: the Timber Wolf holds its guard stance
    this.look.pitch = pitch; this.look.forward = fwd; this.look.up = up; this.look.crouch = crouch; this.look.roll = roll; this.look.phase = phase;
    if (this.rig) {
      this.rig.apply({ x: 0, y: (up - crouch * 0.22) * sz, z: fwd * sz * 1.4, yaw: 0, pitch: pitch - crouch * 0.18, roll, speed: speed / sz, howl, act: guard ? 'guard' : undefined }, dt);
      const f = this.flash > 0 ? 1 : 0, lit = this.flash * 6 * f;
      if (lit !== this.lit || f !== this.litI) {   // written only when the flash changes: every frame of a quiet wolf used to rewrite its materials
        this.lit = lit; this.litI = f;
        for (const m of this.mats) { m.emissive.setRGB(lit, lit, lit); m.emissiveIntensity = f; }
      }
    }
  }
  dispose(): void { this.disposed = true; this.rig?.dispose(); this.rig = null; this.root.removeFromParent(); }
}
export interface WolfAssetLike { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
export interface WolfAssets { alpha: Promise<WolfAssetLike | null>; lesser: Promise<WolfAssetLike | null>; timber?: Promise<WolfAssetLike | null> }
const hash01 = (n: number): number => { const h = Math.sin(n * 12.9898 + 78.233) * 43758.5453; return h - Math.floor(h); };
