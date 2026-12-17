// A hostile person drawn from a static world model (a figure with no skeleton: raider_human.glb) for the combat layer (EnemyViews). It implements the
// slice of Character that EnemyViews uses plus `drive()` (AI state and speed every frame) and `telegraph()` (attack id and wind-up seconds), the same
// contract as WolfFigure, so EnemyViews leaves its locomotion to it. The body is one rigid model, so the animation is the body's weight and lean:
//   walk / run     folk.ts's sway and bob (the model rides on `lift`: a hop in the stride, a lean into a run);
//   alert          looks about;
//   attack         the wind-up gathers: it sits back on its heels, turns its shoulder away and sinks a little (an arm's length of travel, no more);
//                  the strike unwinds that into a lunge: the shoulder comes round, the chest drives forward and down and the body follows through a step;
//                  then it recovers to its stance. (Pure and unit tested: foeAttackPose.)
//   stagger        a flinch (rocked back, a shudder, a white flash);   dead   falls backwards and lies still.
// The model loads lazily; `createFolkEnemy` returns null until it has, and the caller draws the code-built humanoid instead.
import * as THREE from 'three';
import type { AiState } from '@ahoy/shared';
import type { Pose } from './characters';
import { createFolk, type FolkFigure } from './folk';
import { worldModelReady, type WorldModelId } from './model-library';
import { hashStr } from './mesher';

export interface FolkDrive { state: AiState; vel: number; groundY: number; attackId?: string; windup?: number }
const STRIKE = 0.28, RECOVER = 0.55;
const smooth = (x: number): number => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

export interface FoeAttackPose {
  /** Pitch about the body's own left-right axis (+ = leaning forward) and turn of the shoulders about the vertical axis (rad); forward travel (body heights) and sink (body heights). */
  pitch: number; twist: number; forward: number; sink: number;
  phase: 'windup' | 'strike' | 'recover' | 'done';
}
/** The body's attack pose `t` seconds after its telegraph (pure). Continuous at every boundary, and nothing left after `windup + STRIKE + RECOVER`. */
export function foeAttackPose(windup: number, t: number): FoeAttackPose {
  const W = { pitch: -0.2, twist: 0.45, forward: -0.07, sink: 0.04 };     // the gathered position, reached at the end of the wind-up
  const S = { pitch: 0.46, twist: -0.5, forward: 0.3, sink: 0.07 };       // the end of the strike
  const lerp = (a: typeof W, b: typeof W, k: number) => ({ pitch: a.pitch + (b.pitch - a.pitch) * k, twist: a.twist + (b.twist - a.twist) * k, forward: a.forward + (b.forward - a.forward) * k, sink: a.sink + (b.sink - a.sink) * k });
  if (t < windup) return { ...lerp({ pitch: 0, twist: 0, forward: 0, sink: 0 }, W, smooth(t / windup)), phase: 'windup' };
  if (t < windup + STRIKE) { const k = (t - windup) / STRIKE; return { ...lerp(W, S, 1 - (1 - k) * (1 - k)), phase: 'strike' }; }
  if (t < windup + STRIKE + RECOVER) return { ...lerp(S, { pitch: 0, twist: 0, forward: 0, sink: 0 }, smooth((t - windup - STRIKE) / RECOVER)), phase: 'recover' };
  return { pitch: 0, twist: 0, forward: 0, sink: 0, phase: 'done' };
}

export class FolkEnemyFigure {
  readonly root = new THREE.Group();
  /** The attack / fall / flinch transforms ride on this group so folk.ts's own sway (on the model) and EnemyViews' stagger (on the root) never fight them. */
  private readonly body = new THREE.Group();
  readonly height: number;
  private drive_: FolkDrive = { state: 'idle', vel: 0, groundY: 0 };
  private attack: { windup: number; t: number } | null = null;
  private dying = -1; private flinch = 0; private flash = 0; private clock = 0;
  private readonly mats: THREE.MeshStandardMaterial[] = [];
  /** Readouts for tests and debugging. */
  readonly look = { pitch: 0, twist: 0, forward: 0, sink: 0, phase: 'none' as string };

  constructor(private readonly fig: FolkFigure) {
    this.root.name = `foe:${fig.modelId}`; this.height = fig.height;
    this.body.add(fig.root); this.root.add(this.body);
    // Own materials, so a flash on this one does not light every raider.
    fig.root.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const own = (Array.isArray(m.material) ? m.material[0] : m.material).clone() as THREE.MeshStandardMaterial;
      m.material = own; this.mats.push(own);
    });
  }

  // ───────── the slice of Character that EnemyViews uses ─────────
  setWeapon(): void { /* the model wears its own gear */ }
  /** 'fall' = death; 'stagger' = flinch; the other poses are driven by telegraph(). */
  play(pose: Pose): void { if (pose === 'fall') { if (this.dying < 0) this.dying = 0; this.attack = null; } else if (pose === 'stagger' && this.dying < 0) { this.flinch = 0.45; this.attack = null; } }
  stopPlay(): void { this.dying = -1; this.attack = null; this.flinch = 0; }
  playing(): Pose | null { return this.dying >= 0 ? 'fall' : this.flinch > 0 ? 'stagger' : this.attack ? 'slash' : null; }
  setPose(): void { /* driven by drive() */ }
  setFlash(v: number): void { this.flash = v; }
  drive(d: FolkDrive): void { this.drive_ = d; }
  telegraph(_id: string, windup: number): void { if (this.dying < 0) this.attack = { windup: Math.max(0.2, windup), t: 0 }; }

  update(dt: number, t: number): void {
    dt = Math.min(0.1, Math.max(0, dt)); this.clock += dt;
    const d = this.drive_, h = this.height;
    let pitch = 0, twist = 0, forward = 0, sink = 0, roll = 0, up = 0, phase = 'none';
    let act: 'idle' | 'walk' | 'run' | 'look' = d.vel > 3.2 ? 'run' : d.vel > 0.35 ? 'walk' : d.state === 'alert' ? 'look' : 'idle';
    if (this.dying >= 0) {
      this.dying += dt; const k = smooth(this.dying / 0.75);
      pitch = -1.45 * k; sink = 0.1 * k; forward = -0.18 * k; roll = 0.12 * k; act = 'idle'; phase = 'dead';
    } else if (this.attack) {
      const a = this.attack; a.t += dt; const p = foeAttackPose(a.windup, a.t); phase = p.phase;
      if (p.phase === 'done') this.attack = null; else { pitch = p.pitch; twist = p.twist; forward = p.forward; sink = p.sink; act = 'idle'; }
    } else if (this.flinch > 0) {
      this.flinch = Math.max(0, this.flinch - dt); const k = this.flinch / 0.45;
      pitch = -0.28 * Math.sin(k * Math.PI); roll = Math.sin(this.clock * 48) * 0.05 * k; act = 'idle'; phase = 'stagger';
    } else if (d.state === 'attack') act = 'idle';   // waiting for its next swing
    this.look.pitch = pitch; this.look.twist = twist; this.look.forward = forward; this.look.sink = sink; this.look.phase = phase;
    this.fig.setAct(act);
    this.fig.update(dt, t);
    const b = this.body;
    b.rotation.set(pitch, twist, roll, 'YXZ');
    b.position.set(0, up - sink * h, forward * h);
    const f = this.flash > 0 ? 1 : 0;
    for (const m of this.mats) { m.emissive.setRGB(this.flash * 6 * f, this.flash * 6 * f, this.flash * 6 * f); m.emissiveIntensity = f; }
  }
  dispose(): void { for (const m of this.mats) m.dispose(); this.mats.length = 0; this.fig.dispose(); this.root.removeFromParent(); }
}

/** A raider (or any static hostile person) of `modelId`, or null while the model has not loaded (draw the code-built humanoid instead). */
export function createFolkEnemy(modelId: WorldModelId, seedKey: string): FolkEnemyFigure | null {
  if (!worldModelReady(modelId)) return null;
  const fig = createFolk(modelId, hashStr(seedKey, 7));
  return fig ? new FolkEnemyFigure(fig) : null;
}
