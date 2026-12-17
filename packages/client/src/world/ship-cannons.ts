// The ship's cannons: one carriage gun model (public/models/world/props/cannon.glb, built by tools/models/optimize-models.mjs from the supplied
// old_cannon file: vertex-coloured, ~3.8 k triangles, barrel along X with the muzzle at -X) drawn once per gun as ONE InstancedMesh per ship, so even a flagship's
// twenty-one guns are a single draw call. The model is normalised once: muzzle toward +Z, unit length, standing on y = 0, footprint centred.
// ShipVisual (ships.ts) shows its procedural gun until the model is ready and keeps it for good if loading fails.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GunMount } from './ship-cannon-plan';

export const CANNON_PATH = '/models/world/props/cannon.glb';

export interface CannonTemplate {
  /** Unit-length gun: muzzle toward +Z, standing on y = 0, centred in x and z. */
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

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
    (gltf) => (ready = normalise(gltf.scene)),
    (err: unknown) => { console.warn('[ships] cannon model failed to load; using the procedural guns.', err); return (ready = null); },
  );
  return promise;
}

/** The loaded template, null if it failed / cannot load, undefined while it is still loading. */
export const cannonNow = (): CannonTemplate | null | undefined => ready;

/** Merge the model's meshes (world transforms baked), rotate muzzle +X -> +Z, scale to unit length, floor on y = 0. Exported for tests. */
export function normalise(scene: THREE.Object3D): CannonTemplate {
  scene.updateMatrixWorld(true);
  const geos: THREE.BufferGeometry[] = [];
  let material: THREE.Material | null = null;
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    // The file is meshopt-quantised (normalised integers, the node transform undoes it): read everything out as float before applying the matrix.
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
  geometry.computeBoundingBox();
  const b = geometry.boundingBox!, s = 1 / Math.max(1e-6, b.max.z - b.min.z);
  geometry.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2);
  geometry.scale(s, s, s);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const m = (material ?? new THREE.MeshStandardMaterial()) as THREE.MeshStandardMaterial;
  const mat = m.clone();
  mat.vertexColors = !!geometry.getAttribute('color');
  mat.roughness = 0.62; mat.metalness = 0.35;
  return { geometry, material: mat };
}

/** One InstancedMesh for a whole ship's guns (body-local mounts). Fixed for the ship's lifetime; `kick` animates the recoil. */
export class CannonBattery {
  readonly mesh: THREE.InstancedMesh;
  private readonly base: THREE.Matrix4[] = [];
  /** 0..1 recoil per mount (decays); the gun slides back along its own axis by `kickDist` metres at 1. */
  private readonly recoil: number[];
  private readonly dirty = new THREE.Matrix4();
  private readonly axis = new THREE.Vector3();
  private active = 0;

  constructor(template: CannonTemplate, private readonly mounts: readonly GunMount[]) {
    this.mesh = new THREE.InstancedMesh(template.geometry, template.material, Math.max(1, mounts.length));
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;       // the bounding sphere is the one unit gun: the whole battery is spread over the hull
    this.mesh.name = 'cannons';
    this.recoil = mounts.map(() => 0);
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    mounts.forEach((m, i) => {
      q.setFromAxisAngle(up, m.yaw);
      this.base.push(new THREE.Matrix4().compose(new THREE.Vector3(m.x, m.y, m.z), q.clone(), new THREE.Vector3(m.len, m.len, m.len)));
      this.mesh.setMatrixAt(i, this.base[i]!);
    });
    this.mesh.count = mounts.length;
    this.mesh.instanceMatrix.needsUpdate = true;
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

  dispose(): void { this.mesh.dispose(); }
}
