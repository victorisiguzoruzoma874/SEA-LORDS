// Central camera manager: decides which rig drives the render camera (on-foot over-the-shoulder, sailing chase, on-deck, lobby), keeps the free-look
// key and mouse routing in one place, resets free-look on every mode change, and blends the pose across a switch so boarding and landing never cut.
// It owns no animation loop: world/index.ts calls `update()` once per frame after the active rig has written its pose into the external camera.
import type * as THREE from 'three';
import { smoothstep } from './camera-blend';

export type CameraMode = 'onfoot' | 'sailing' | 'deck' | 'lobby';
/** Seconds a rig switch (boarding / landing) takes to glide. */
export const MODE_BLEND_SEC = 0.6;

/** What the manager needs from a rig that has a free-look (both the on-foot rig and the sailing CameraRig provide these). */
export interface LookRig {
  setFreeLook(on: boolean): void;
  /** Mouse / drag motion (px). Returns true when it was consumed. */
  lookBy(dx: number, dy: number): boolean;
  zoomBy(factor: number): boolean;
}

export class CameraManager {
  mode: CameraMode = 'lobby';
  private held = false;
  private blendT = 1;
  private lastPos: THREE.Vector3; private lastQuat: THREE.Quaternion; private lastFov: number;
  private fromPos: THREE.Vector3; private fromQuat: THREE.Quaternion; private fromFov: number;
  private rigs: Partial<Record<CameraMode, LookRig>> = {};

  constructor(private cam: THREE.PerspectiveCamera, private altHeld: (code: string) => boolean = (c) => c === 'AltLeft') {
    this.lastPos = cam.position.clone(); this.lastQuat = cam.quaternion.clone(); this.lastFov = cam.fov;
    this.fromPos = cam.position.clone(); this.fromQuat = cam.quaternion.clone(); this.fromFov = cam.fov;
  }

  register(mode: CameraMode, rig: LookRig): void { this.rigs[mode] = rig; }

  /** Free-look held (Left Alt): applies to the active rig only. */
  get freeLookHeld(): boolean { return this.held; }
  setFreeLook(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    this.rigs[this.mode]?.setFreeLook(on);
  }
  /** Key events (the world installs them once). Returns true when the event was the free-look key (so the caller can preventDefault). */
  key(code: string, down: boolean): boolean {
    if (!this.altHeld(code)) return false;
    this.setFreeLook(down && (this.mode === 'onfoot' || this.mode === 'sailing'));
    return true;
  }
  lookBy(dx: number, dy: number): boolean { return this.rigs[this.mode]?.lookBy(dx, dy) ?? false; }
  zoomBy(factor: number): boolean { return this.rigs[this.mode]?.zoomBy(factor) ?? false; }

  /**
   * Switch rig. Free-look never carries across (each rig starts at rest), the outgoing pose is remembered and the new pose glides from it.
   * Call every frame with the mode the game state calls for; it only acts on a change.
   */
  setMode(m: CameraMode): boolean {
    if (m === this.mode) return false;
    const old = this.mode;
    this.rigs[old]?.setFreeLook(false);
    this.mode = m;
    this.held = false;
    // Glide only between the two world rigs; the lobby and on-deck have their own blends (index.ts).
    const glide = (old === 'onfoot' || old === 'sailing') && (m === 'onfoot' || m === 'sailing');
    this.blendT = glide ? 0 : 1;
    this.fromPos.copy(this.lastPos); this.fromQuat.copy(this.lastQuat); this.fromFov = this.lastFov;
    return true;
  }

  /** Reset free-look and snap (death, respawn, reconnect). */
  reset(): void { this.rigs[this.mode]?.setFreeLook(false); this.held = false; this.blendT = 1; }

  /** After the active rig wrote the external camera: blend a fresh switch, then remember the pose. Returns the FOV to use (blended). */
  update(dt: number, fov: number): number {
    let out = fov;
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + dt / MODE_BLEND_SEC);
      const w = smoothstep(this.blendT);
      this.cam.position.lerpVectors(this.fromPos, this.cam.position, w);
      this.cam.quaternion.slerpQuaternions(this.fromQuat, this.cam.quaternion, w);
      out = this.fromFov + (fov - this.fromFov) * w;
    }
    this.lastPos.copy(this.cam.position); this.lastQuat.copy(this.cam.quaternion); this.lastFov = out;
    return out;
  }
}
