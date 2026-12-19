// 3D for Saltborn Cay: the broken hull and searchable containers in Smuggler's Cove, gatherables, and the scavenger camp
// in the cove (gone once flag_saltborn_cove_cleared is set).
// Budget: everything repeated is an InstancedMesh (2 draw calls for all containers/gatherables); the hull is a
// handful of boxes sharing two materials. The whole group is built
// lazily when the camera first nears the cay and hidden when far, so open sea pays nothing.
import * as THREE from 'three';
import { FLAG, ISLANDS, SALTBORN, groundY, saltbornLayout, type Container } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { QuestWorld } from './quest-world';

const SHOW_DIST = 260;     // m from the cay centre (focus) before anything is built/shown
const def = ISLANDS.find(i => i.id === SALTBORN)!;

const mat = (c: number, rough = 0.9) => new THREE.MeshStandardMaterial({ color: c, roughness: rough, flatShading: true });

export class QuestPropsLayer {
  readonly group = new THREE.Group();
  private built = false;
  private containers!: THREE.InstancedMesh;
  private containerData: Container[] = [];
  private gather!: THREE.InstancedMesh;
  private camp = new THREE.Group();
  private lastSig = '';
  private owned: { dispose(): void }[] = [];

  constructor(scene: THREE.Scene, private readonly getWorld: () => QuestWorld | null) {
    this.group.name = 'quest-props';
    this.group.visible = false;
    scene.add(this.group);
  }

  get isBuilt(): boolean { return this.built; }
  get campVisible(): boolean { return this.camp.visible; }

  update(dt: number, t: number, focus: { x: number; z: number }, quality: Quality): void {
    if (!this.getWorld()) return;
    const near = Math.hypot(focus.x - def.x, focus.z - def.z) < def.radius + SHOW_DIST;
    if (near && !this.built) this.build(quality);
    this.group.visible = near && this.built;
    if (!this.group.visible) return;
    this.syncWorld();
  }

  private build(_quality: Quality): void {
    this.built = true;
    const L = saltbornLayout();
    const wood = mat(0x7a5a38), dark = mat(0x3d2c1c), rope = mat(0xb09a6a), sail = mat(0xd8caa0);
    this.owned.push(wood, dark, rope, sail);
    const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, ry = 0, rz = 0, rx = 0) => {
      const g = new THREE.BoxGeometry(w, h, d); this.owned.push(g);
      const me = new THREE.Mesh(g, m); me.position.set(x, y, z); me.rotation.set(rx, ry, rz); me.castShadow = true; me.userData.skipAutoShadow = false;
      return me;
    };

    // ── Containers: one InstancedMesh (crate-ish box; kind sets size/colour) ──
    this.containerData = L.containers;
    const cg = new THREE.BoxGeometry(1, 1, 1); this.owned.push(cg);
    this.containers = new THREE.InstancedMesh(cg, mat(0xffffff), L.containers.length);
    this.containers.castShadow = true; this.containers.frustumCulled = false;
    this.group.add(this.containers);
    this.owned.push(this.containers.material as THREE.Material, this.containers);

    // ── Gatherables: one InstancedMesh of small cones ──
    const gg = new THREE.ConeGeometry(0.28, 0.5, 5); this.owned.push(gg);
    this.gather = new THREE.InstancedMesh(gg, mat(0xffffff), L.gatherables.length);
    L.gatherables.forEach((g, i) => {
      const m = new THREE.Matrix4().setPosition(g.x, groundY(g.x, g.z) + 0.25, g.z);
      this.gather.setMatrixAt(i, m);
      this.gather.setColorAt(i, new THREE.Color(g.item === 'driftwood' ? 0x9b7b52 : g.item === 'herb_sea_sage' ? 0x6fa070 : 0xd0603c));
    });
    this.gather.frustumCulled = false;
    this.group.add(this.gather);
    this.owned.push(this.gather.material as THREE.Material, this.gather);

    // ── Broken hull at the wreck zone (≈10 boxes, two materials) ──
    const wz = L.zones.find(z => z.id === 'saltborn_broken_hull')!;
    const wy = groundY(wz.x, wz.z);
    const hull = new THREE.Group(); hull.position.set(wz.x, wy, wz.z); hull.rotation.y = 0.6;
    hull.add(box(2.6, 1.3, 9, dark, 0, 0.6, 0, 0, 0, 0.12));            // keel section, listing
    hull.add(box(0.25, 1.8, 7, wood, -1.4, 1.2, 0.4, 0, 0.35));          // port ribs
    hull.add(box(0.25, 1.4, 6, wood, 1.4, 1.0, -0.4, 0, -0.5));          // starboard ribs
    hull.add(box(0.3, 5.5, 0.3, wood, 0.2, 2.8, -2.5, 0, 0.18));         // broken mast stub
    hull.add(box(2.4, 0.08, 1.8, sail, 0.9, 3.4, -2.2, 0.3, 0.2));       // torn sail
    hull.add(box(2.2, 0.35, 2.0, dark, 0.1, 0.4, 4.6, 0.4, 0, -0.35));   // stern timbers
    this.group.add(hull);

    // ── Scavenger camp in the cove (removed once the cove is cleared) ──
    const cz = L.zones.find(z => z.id === 'saltborn_cove')!;
    const e = L.encounters.find(x => x.id === 'enc_cove_scavengers')!;
    const cx = e.spawns.reduce((a, s) => a + s.x, 0) / e.spawns.length, czz = e.spawns.reduce((a, s) => a + s.z, 0) / e.spawns.length;
    this.camp.position.set(cx, groundY(cx, czz), czz);
    const tent = new THREE.ConeGeometry(1.2, 1.5, 4); this.owned.push(tent);
    const tm = new THREE.Mesh(tent, sail); tm.position.set(0, 0.75, 0); tm.rotation.y = Math.PI / 4;
    this.camp.add(tm, box(0.5, 0.25, 0.5, dark, 1.8, 0.12, 0.6));
    void cz;
    this.group.add(this.camp);
    this.syncWorld(true);
  }

  /** Apply per-player/world state: opened containers dim, stage and camp follow world flags. Cheap; runs per frame, writes on change. */
  private syncWorld(force = false): void {
    const w = this.getWorld();
    if (!w) return;
    const cleared = w.worldChanged(FLAG.coveCleared);
    const opened = this.containerData.map(c => w.progress.claimedRewards.includes(`container:${c.id}`));
    const sig = `${cleared}|${opened.map(o => (o ? 1 : 0)).join('')}|${w.progress.flags.includes(FLAG.weaponsFound)}`;
    if (!force && sig === this.lastSig) return;
    this.lastSig = sig;
    this.camp.visible = !cleared;
    const m = new THREE.Matrix4(), c = new THREE.Color();
    const size: Record<Container['kind'], [number, number, number, number]> = {
      crate: [0.9, 0.7, 0.9, 0x8a6a40], barrel: [0.7, 0.95, 0.7, 0x5d4026], locker: [0.8, 1.3, 0.6, 0x4f5a60],
      chest: [1.0, 0.65, 0.65, 0x9a7a2a], wreckage: [1.8, 0.4, 0.9, 0x4a3826],
    };
    this.containerData.forEach((k, i) => {
      const [sx, sy, sz, col] = size[k.kind];
      const hidden = !!k.hiddenUntil && !w.progress.flags.includes(k.hiddenUntil);
      const s = hidden ? 0.0001 : 1;                          // the hidden cache does not exist visually until discoverable
      m.compose(new THREE.Vector3(k.x, groundY(k.x, k.z) + sy / 2, k.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, i * 1.7, opened[i] ? 0.12 : 0)), new THREE.Vector3(sx * s, sy * (opened[i] ? 0.8 : 1) * s, sz * s));
      this.containers.setMatrixAt(i, m);
      this.containers.setColorAt(i, c.setHex(col).multiplyScalar(opened[i] ? 0.55 : 1));
    });
    this.containers.instanceMatrix.needsUpdate = true;
    if (this.containers.instanceColor) this.containers.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const o of this.owned) o.dispose();
    this.owned = []; this.built = false;
  }
}
