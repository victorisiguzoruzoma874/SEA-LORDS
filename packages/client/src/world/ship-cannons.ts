// The ship's cannons: one carriage gun model (public/models/world/props/cannon.glb, built by tools/models/optimize-models.mjs from the supplied
// old_cannon file: vertex-coloured, ~3.8 k triangles, barrel along X with the muzzle at -X) drawn once per gun as ONE InstancedMesh per ship, so even a flagship's
// twenty-one guns are a single draw call. The model is normalised once: muzzle toward +Z, unit length, standing on y = 0, footprint centred.
// ShipVisual (ships.ts) shows its procedural gun until the model is ready and keeps it for good if loading fails.
//
// Level of detail (performance phase 1): every gun costs the full model's ~3.8 k triangles, ten times the rest of a small ship, and a scene with several ships paid it
// for every one of them. A battery therefore owns three InstancedMeshes that SHARE one instance-matrix buffer (placement, recoil and orientation are written once):
//   full  the model itself, up to LOD.full metres from the camera focus,
//   mid   the same model simplified to ~400 triangles (cannon_mid.glb, same source, same vertex colours, the same normalisation frame so it lines up exactly), up to LOD.mid,
//   far   a ~36 triangle carriage-and-barrel built in code from the model's own bounds and colours, up to LOD.hide; beyond that the guns are not drawn (sub-pixel).
// Only one of them is visible at a time; the tier changes with hysteresis so a ship sitting on a boundary does not flicker. Geometry and material are shared by every ship.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GunMount } from './ship-cannon-plan';

export const CANNON_PATH = '/models/world/props/cannon.glb';
export const CANNON_MID_PATH = '/models/world/props/cannon_mid.glb';

/** Distances (m, from the camera focus to the ship) at which a battery changes level of detail, and the relative dead band around each. */
export const LOD = { full: 100, mid: 260, hide: 700, hysteresis: 0.08 } as const;
export type CannonTier = 0 | 1 | 2 | 3;   // 0 full, 1 mid, 2 far, 3 not drawn

export interface CannonTemplate {
  /** Unit-length gun: muzzle toward +Z, standing on y = 0, centred in x and z. */
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** ~400 triangle version of `geometry` in the same frame (absent when its file failed to load: the full model then serves the mid range too). */
  mid?: THREE.BufferGeometry;
  /** ~36 triangle version built in code from the model's bounds and colours. */
  far?: THREE.BufferGeometry;
  /** The normalisation applied to the full model (so the other levels can be put in exactly the same frame). */
  frame?: NormFrame;
}
/** Rotate muzzle +X -> +Z, then translate by (tx,ty,tz) and scale uniformly. */
export interface NormFrame { tx: number; ty: number; tz: number; s: number }

let promise: Promise<CannonTemplate | null> | null = null;
let ready: CannonTemplate | null | undefined;

/** True where models can load (a browser). Node tests and the server never fetch. */
const canLoad = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';

/** Start (or reuse) the load. Resolves to null when it cannot load. */
export function loadCannon(): Promise<CannonTemplate | null> {
  if (promise) return promise;
  if (!canLoad()) { ready = null; return (promise = Promise.resolve(null)); }
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  promise = loader.loadAsync(CANNON_PATH).then(
    async (gltf) => {
      const tpl = normalise(gltf.scene);
      // The lower levels are optional: a missing mid file only means ships keep the full model out to the far range.
      try { tpl.mid = normaliseGeometry((await loader.loadAsync(CANNON_MID_PATH)).scene, tpl.frame); } catch { /* full model serves the mid range */ }
      tpl.far = farGeometry(tpl.geometry);
      return (ready = tpl);
    },
    (err: unknown) => { console.warn('[ships] cannon model failed to load; using the procedural guns.', err); return (ready = null); },
  );
  return promise;
}

/** The loaded template, null if it failed / cannot load, undefined while it is still loading. */
export const cannonNow = (): CannonTemplate | null | undefined => ready;

/** Merge the model's meshes with their world transforms baked in and float attributes (the files are meshopt-quantised: normalised integers, the node transform undoes it). */
function mergedMeshes(scene: THREE.Object3D): { geometry: THREE.BufferGeometry; material: THREE.Material | null } {
  scene.updateMatrixWorld(true);
  const geos: THREE.BufferGeometry[] = [];
  let material: THREE.Material | null = null;
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const src = o.geometry, g = new THREE.BufferGeometry();
    for (const k of ['position', 'normal', 'color'] as const) {
      const at = src.getAttribute(k); if (!at) continue;
      const size = k === 'color' ? 3 : at.itemSize, f = new Float32Array(at.count * size);
      for (let i = 0; i < at.count; i++) { f[i * size] = at.getX(i); f[i * size + 1] = at.getY(i); f[i * size + 2] = at.getZ(i); }
      g.setAttribute(k, new THREE.BufferAttribute(f, size));
    }
    if (src.index) g.setIndex(src.index.clone());
    g.applyMatrix4(o.matrixWorld);
    geos.push(g.index ? g.toNonIndexed() : g);
    material ??= Array.isArray(o.material) ? o.material[0]! : o.material;
  });
  const geometry = geos.length === 1 ? geos[0]! : mergeGeometries(geos)!;
  geometry.rotateY(Math.PI / 2);                        // the model's muzzle points to -X (the thick breech dome and its handle are at +X): turn the muzzle to +Z
  return { geometry, material };
}

/** A lower level of detail of the same gun, put through the full model's frame so the two line up exactly. */
export function normaliseGeometry(scene: THREE.Object3D, frame: NormFrame | undefined): THREE.BufferGeometry {
  const { geometry } = mergedMeshes(scene);
  if (frame) { geometry.translate(frame.tx, frame.ty, frame.tz); geometry.scale(frame.s, frame.s, frame.s); }
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/** Merge the model's meshes (world transforms baked), rotate muzzle +X -> +Z, scale to unit length, floor on y = 0. Exported for tests. */
export function normalise(scene: THREE.Object3D): CannonTemplate {
  const { geometry, material } = mergedMeshes(scene);
  geometry.computeBoundingBox();
  const b = geometry.boundingBox!, s = 1 / Math.max(1e-6, b.max.z - b.min.z);
  const frame: NormFrame = { tx: -(b.min.x + b.max.x) / 2, ty: -b.min.y, tz: -(b.min.z + b.max.z) / 2, s };
  geometry.translate(frame.tx, frame.ty, frame.tz);
  geometry.scale(s, s, s);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const m = (material ?? new THREE.MeshStandardMaterial()) as THREE.MeshStandardMaterial;
  const mat = m.clone();
  mat.vertexColors = !!geometry.getAttribute('color');
  mat.roughness = 0.62; mat.metalness = 0.35;
  return { geometry, material: mat, frame };
}

/**
 * The far level: a carriage block and a six-sided barrel (36 triangles), sized from the full model's own bounds and coloured from its own vertex colours (the
 * lower part of the model is carriage and wheels, the upper part the iron barrel), so it reads as the same gun from a distance. Exported for tests.
 */
export function farGeometry(full: THREE.BufferGeometry): THREE.BufferGeometry {
  full.computeBoundingBox();
  const b = full.boundingBox!, w = b.max.x - b.min.x, h = b.max.y - b.min.y, l = b.max.z - b.min.z;
  const pos = full.getAttribute('position'), col = full.getAttribute('color');
  const wood = new THREE.Color(0.32, 0.2, 0.1), iron = new THREE.Color(0.14, 0.14, 0.15);
  if (col) {
    const lo = [0, 0, 0], hi = [0, 0, 0]; let nl = 0, nh = 0;
    for (let i = 0; i < pos.count; i++) {
      const t = pos.getY(i) < b.min.y + h * 0.4 ? lo : hi;
      t[0]! += col.getX(i); t[1]! += col.getY(i); t[2]! += col.getZ(i);
      if (t === lo) nl++; else nh++;
    }
    if (nl) wood.setRGB(lo[0]! / nl, lo[1]! / nl, lo[2]! / nl);
    if (nh) iron.setRGB(hi[0]! / nh, hi[1]! / nh, hi[2]! / nh);
  }
  const part = (g: THREE.BufferGeometry, c: THREE.Color): THREE.BufferGeometry => {
    const n = g.toNonIndexed(); n.deleteAttribute('uv');
    const a = new Float32Array(n.getAttribute('position').count * 3);
    for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; }
    n.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return n;
  };
  const carriage = new THREE.BoxGeometry(w * 0.9, h * 0.42, l * 0.55).translate(0, h * 0.21, -l * 0.08);
  const r = Math.min(w, h) * 0.2;
  const barrel = new THREE.CylinderGeometry(r * 0.8, r, l * 0.98, 6, 1).rotateX(Math.PI / 2).translate(0, h * 0.5, 0);   // a little thicker at the breech (-z)
  const g = mergeGeometries([part(carriage, wood), part(barrel, iron)])!;
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

/** The level a battery should be at for distance `d` (m) from `current`, with a dead band around each boundary so a ship on the line does not flicker. Exported for tests. */
export function cannonTier(d: number, current: CannonTier, hasMid = true): CannonTier {
  const edges = [LOD.full, LOD.mid, LOD.hide], h = LOD.hysteresis;
  let t = 0;
  for (let i = 0; i < 3; i++) {
    // Already beyond this edge: stay beyond it until clearly back inside; otherwise go beyond it only when clearly outside.
    const beyond = current > i ? d > edges[i]! * (1 - h) : d > edges[i]! * (1 + h);
    if (beyond) t = i + 1; else break;
  }
  return (!hasMid && t === 1 ? 0 : t) as CannonTier;
}

/**
 * A ship's guns (body-local mounts), fixed for its lifetime; `fire` animates the recoil, `setDistance` picks the level of detail. All levels are InstancedMeshes
 * that share ONE instance-matrix buffer, so recoil is written once; exactly one is visible at a time (one draw call). Culling uses the real extent of the battery.
 */
export class CannonBattery {
  /** Parent of the three levels: attach THIS to the ship. */
  readonly root = new THREE.Group();
  /** The full-detail level (kept as the primary handle: instance matrices, count, tests). */
  readonly mesh: THREE.InstancedMesh;
  private readonly levels: THREE.InstancedMesh[];
  private tier: CannonTier = 0;
  private readonly base: THREE.Matrix4[] = [];
  /** 0..1 recoil per mount (decays); the gun slides back along its own axis by `kickDist` metres at 1. */
  private readonly recoil: number[];
  private readonly dirty = new THREE.Matrix4();
  private readonly axis = new THREE.Vector3();
  private active = 0;

  constructor(template: CannonTemplate, private readonly mounts: readonly GunMount[]) {
    const n = Math.max(1, mounts.length);
    this.mesh = new THREE.InstancedMesh(template.geometry, template.material, n);
    const geos = [template.geometry, template.mid ?? template.geometry, template.far ?? template.geometry];
    this.levels = [this.mesh, ...geos.slice(1).map((g) => {
      const m = new THREE.InstancedMesh(g, template.material, n);
      m.instanceMatrix = this.mesh.instanceMatrix;     // one buffer for every level
      return m;
    })];
    this.levels.forEach((m, i) => {
      m.castShadow = i < 2; m.receiveShadow = i < 2;   // the far level is a few pixels: it neither casts nor needs to receive
      m.name = ['cannons', 'cannons-mid', 'cannons-far'][i]!;
      m.userData.skipAutoShadow = true;                // world/index.ts's scene scan would switch shadows back on for every standard-material mesh
      m.visible = i === 0;
      this.root.add(m);
    });
    this.root.name = 'cannon-battery';
    this.recoil = mounts.map(() => 0);
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    mounts.forEach((m, i) => {
      q.setFromAxisAngle(up, m.yaw);
      this.base.push(new THREE.Matrix4().compose(new THREE.Vector3(m.x, m.y, m.z), q.clone(), new THREE.Vector3(m.len, m.len, m.len)));
      this.mesh.setMatrixAt(i, this.base[i]!);
    });
    for (const m of this.levels) m.count = mounts.length;
    this.mesh.instanceMatrix.needsUpdate = true;
    // Real bounds for frustum and shadow-range culling: the sphere around every gun (grown by the recoil travel), not the single unit gun's sphere. Fixed mounts: computed once.
    for (const m of this.levels) {
      m.computeBoundingSphere();
      if (m.boundingSphere) m.boundingSphere.radius += 1;
      m.computeBoundingBox();
      m.boundingBox?.expandByScalar(1);
      m.frustumCulled = true;
    }
  }

  /** The level in use (0 full, 1 mid, 2 far, 3 none). */
  get level(): CannonTier { return this.tier; }

  /** Triangles drawn by the battery's current level (every level is one draw call). */
  get triangles(): number {
    if (this.tier === 3) return 0;
    const g = this.levels[this.tier]!.geometry;
    return (g.index ? g.index.count : g.getAttribute('position').count) / 3 * this.mounts.length;
  }

  /** Pick the level for a ship `d` metres from the camera focus (call once per frame; cheap). */
  setDistance(d: number): void {
    const t = cannonTier(d, this.tier, this.levels[1]!.geometry !== this.levels[0]!.geometry);
    if (t === this.tier) return;
    this.tier = t;
    this.levels.forEach((m, i) => { m.visible = i === t; });
  }

  /** A broadside (or the bow chasers) fired: the guns of that side slam back; they run out again over ~0.9 s. */
  fire(side: GunMount['side']): void {
    this.mounts.forEach((m, i) => { if (m.side === side) this.recoil[i] = 1; });
    this.active = 1;
  }

  /** Advance the recoil. Cheap when nothing is moving. */
  update(dt: number): void {
    if (!this.active) return;
    let any = false;
    for (let i = 0; i < this.mounts.length; i++) {
      const r = this.recoil[i]!;
      if (r <= 0) continue;
      const next = Math.max(0, r - dt / 0.9);
      this.recoil[i] = next;
      const m = this.mounts[i]!;
      // Fast slam back, slow ease out: a sharp rise-and-fall over the first fifth, then a long return.
      const k = next > 0.8 ? (1 - next) / 0.2 : (next / 0.8) ** 2;
      this.axis.set(Math.sin(m.yaw), 0, Math.cos(m.yaw));
      this.dirty.copy(this.base[i]!);
      this.dirty.elements[12] -= this.axis.x * 0.45 * m.len / 2.4 * k;
      this.dirty.elements[14] -= this.axis.z * 0.45 * m.len / 2.4 * k;
      this.mesh.setMatrixAt(i, this.dirty);
      if (next > 0) any = true; else this.mesh.setMatrixAt(i, this.base[i]!);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!any) this.active = 0;
  }

  dispose(): void { for (const m of this.levels) m.dispose(); this.root.removeFromParent(); }
}
