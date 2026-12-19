// Island landings: the procedural low-poly pier, merchant stand and castaway campfire of every island in the shared layout
// (shared/src/settlements.ts), the dirt paths, campfire glow, and the merchant who keeps the stand. The layout is
// deterministic and shared with the server, which makes the same buildings solid for walkers, so what you bump into is
// what you see.
//
// Cost: all solid geometry of an island is merged into ONE vertex-coloured mesh (+1 for the paths); the fires are a
// handful of additive sprites.
import * as THREE from 'three';
import {
  groundY, islandLayout, merchantRoutine, npcLook, type AtmosphereState, type Building, type BuildingKind, type IslandDef, type MerchantPost, type Path,
} from '@ahoy/shared';
import type { Quality } from '../state/store';
import { CHARACTER_HEIGHT, createCharacter, type Character, type Pose } from './characters';
import { NpcLoco } from './characters/npc-loco';
import type { Locomotion } from './characters/locomotion';
import { Mesher, hashStr } from './mesher';
import { routineFade } from './islandlife';
import { applyBuildingDetail } from './building-textures';
import { dockExtras, timberBuilding } from './building-detail';
import { HAUNTED_ISLAND, ruinedBuilding } from './ruined-landing';
import { createFolk, type FolkAct } from './folk';
import { canLoadWorldModels, loadWorldModels } from './model-library';

/** 0 = low (silhouettes only), 1 = medium (doors, windows, props), 2 = high (small details). */
export type Detail = 0 | 1 | 2;
/** Same on every quality level: graphics quality only changes how things are drawn, never what is in the world (fairness). */
export const DETAIL: Record<Quality, Detail> = { low: 2, medium: 2, high: 2 };

export interface Vec3 { x: number; y: number; z: number }

const PLANK = '#6a4a30', PLANK_LIGHT = '#8a6a46', STONE = '#8d887e', STONE_DARK = '#6e695f', DIRT = '#7d633f';

// ───────── Pure placement helpers (unit-tested) ─────────

/** The four corners of a building's footprint in world coordinates, going round. */
export function footprintCorners(b: Pick<Building, 'x' | 'z' | 'yaw' | 'w' | 'd'>): [number, number][] {
  const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw);
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sz]) => {
    const lx = (sx * b.w) / 2, lz = (sz * b.d) / 2;
    return [b.x + lx * cos + lz * sin, b.z - lx * sin + lz * cos];
  });
}

/** Ground heights under a footprint (centre + corners + edge midpoints). */
function footprintGround(b: Building): number[] {
  const c = footprintCorners(b);
  const pts: [number, number][] = [[b.x, b.z], ...c];
  for (let i = 0; i < 4; i++) { const a = c[i], d = c[(i + 1) % 4]; pts.push([(a[0] + d[0]) / 2, (a[1] + d[1]) / 2]); }
  return pts.map(([x, z]) => groundY(x, z));
}

/** Height of the floor of a building: the highest ground under it, so no slope pokes through the walls. */
export function floorY(b: Building): number {
  if (b.kind === 'dock') return 0;
  return Math.max(...footprintGround(b), 0.4);
}

/** How far the foundation pad reaches down from the floor to the lowest ground under the building (m). */
export function padDepth(b: Building): number {
  if (b.kind === 'dock') return 0;
  return Math.max(0, floorY(b) - Math.min(...footprintGround(b))) + 0.45;
}

// ───────── Building builders ─────────

export interface BuildOut {
  solid: Mesher;
  /** Windows and lamp glass: drawn with a basic material tinted dark by day, warm at night. */
  windows: Mesher;
  fires: Vec3[];
  smokes: Vec3[];
  boats: number;
}
export const newBuildOut = (): BuildOut => ({ solid: new Mesher(), windows: new Mesher(), fires: [], smokes: [], boats: 0 });

function dock(b: Building, o: BuildOut, d: Detail): void {
  const m = o.solid;
  // Deck at height b.y (0.7) over the water: the local frame's origin is sea level.
  m.box(0, b.y - 0.2, 0, b.w, 0.2, b.d, PLANK_LIGHT, '#9a7a52');
  if (d > 0) for (let z = -b.d / 2 + 0.6; z < b.d / 2; z += 1.2) m.box(0, b.y - 0.02, z, b.w + 0.2, 0.05, 0.08, PLANK);
  const posts = Math.max(3, Math.floor(b.d / 3));
  for (let i = 0; i <= posts; i++) {
    const z = -b.d / 2 + (i / posts) * b.d;
    for (const sx of [-1, 1]) m.cyl(sx * (b.w / 2 + 0.05), -2.6, z, 0.16, 0.14, 3.6 + b.y, d > 0 ? 6 : 4, PLANK);
  }
  m.cyl(0, b.y, b.d / 2 - 0.3, 0.2, 0.2, 0.5, 6, PLANK, true);
  // Moored rowboats alongside the far end of the pier.
  for (let k = 0; k < 2; k++) {
    const side = k ? -1 : 1, bx = side * (b.w / 2 + 1.5), bz = b.d * (k ? 0.12 : 0.3);
    m.box(bx, -0.18, bz, 1.4, 0.55, 3.6, k ? '#7a4a2a' : '#3f6a8a', '#2a1c12');
    m.box(bx, -0.1, bz + 2.0, 0.9, 0.4, 0.8, k ? '#7a4a2a' : '#3f6a8a', '#2a1c12');
    if (d > 0) m.box(bx, 0.15, bz, 1.0, 0.06, 0.5, PLANK_LIGHT);
  }
}

function campfire(b: Building, o: BuildOut, d: Detail): void {
  const m = o.solid, n = d > 0 ? 8 : 6;
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; m.box(Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7, 0.3, 0.22, 0.3, STONE_DARK, STONE); }
  m.box(0, 0.05, 0, 1.0, 0.14, 0.14, '#3a2a1c'); m.box(0, 0.05, 0, 0.14, 0.14, 1.0, '#3a2a1c');
  if (d > 0) m.box(0, 0.18, 0, 0.8, 0.12, 0.12, '#2a1c12');
  const p = m.to(0, 0.45, 0);
  o.fires.push({ x: p[0], y: p[1], z: p[2] });
  o.smokes.push({ x: p[0], y: p[1] + 0.4, z: p[2] });
}

/** The code-built building (no foundation pad): boxes, roofs and props, plus its fires and smoke points. */
function proceduralBuilding(b: Building, d: Detail, o: BuildOut, ruined = false): void {
  if (ruined && ruinedBuilding(b, d, o)) return;   // Whisper Steps: the landing has fallen into ruin
  switch (b.kind) {
    case 'storehouse': timberBuilding(b, o, d); break;
    case 'dock': dock(b, o, d); dockExtras(b, o, d); o.boats += 2; break;
    case 'campfire': campfire(b, o, d); break;
  }
}

/** Append one building to the outputs. `x, z` are island-local; the foundation pad is added for the stand. */
export function buildBuilding(b: Building, def: IslandDef, d: Detail, o: BuildOut): void {
  const fy = floorY(b);
  const lx = b.x - def.x, lz = b.z - def.z, by = b.kind === 'dock' ? 0 : fy;
  o.solid.base(lx, by, lz, b.yaw);
  o.windows.base(lx, by, lz, b.yaw);
  // Foundation pad: a stone-and-earth block from the lowest ground up to the floor, a little wider than the building.
  if (b.kind !== 'dock' && b.kind !== 'campfire') {
    const pd = padDepth(b);
    if (pd > 0.1) o.solid.box(0, -pd + 0.02, 0, b.w + 0.7, pd, b.d + 0.7, DIRT, STONE_DARK);
  }
  proceduralBuilding(b, d, o, def.id === HAUNTED_ISLAND);
}

// ───────── Paths ─────────

/** Ground-hugging dirt ribbons along each path; only the parts over dry land are drawn. */
export function buildPaths(def: IslandDef, paths: readonly Path[], step = 1.8): Mesher {
  const m = new Mesher();
  for (const p of paths) {
    // Resample the polyline (a smooth quadratic through its three points when there is a bend).
    const pts: { x: number; z: number }[] = [];
    const P = p.points;
    const segs = Math.max(2, Math.ceil(Math.hypot(P[P.length - 1].x - P[0].x, P[P.length - 1].z - P[0].z) / step));
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      if (P.length >= 3) pts.push({ x: (1 - t) * (1 - t) * P[0].x + 2 * (1 - t) * t * P[1].x + t * t * P[2].x, z: (1 - t) * (1 - t) * P[0].z + 2 * (1 - t) * t * P[1].z + t * t * P[2].z });
      else pts.push({ x: P[0].x + (P[P.length - 1].x - P[0].x) * t, z: P[0].z + (P[P.length - 1].z - P[0].z) * t });
    }
    const hw = p.width / 2;
    const edge = pts.map((q, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const nx = -dz / l, nz = dx / l;
      const L = { x: q.x + nx * hw, z: q.z + nz * hw }, R = { x: q.x - nx * hw, z: q.z - nz * hw };
      return { L, R, ok: [q, L, R].every(v => groundY(v.x, v.z) > 0.35) };
    });
    for (let i = 0; i + 1 < edge.length; i++) {
      const a = edge[i], b = edge[i + 1];
      if (!a.ok || !b.ok) continue;
      const v = (pt: { x: number; z: number }): [number, number, number] => [pt.x - def.x, groundY(pt.x, pt.z) + 0.07, pt.z - def.z];
      const shade = i % 2 ? '#8a6f48' : '#7d633f';
      // Counter-clockwise seen from above (+Y): L→R is the ribbon's width direction.
      m.rawTri(v(a.L), v(b.L), v(a.R), shade).rawTri(v(a.R), v(b.L), v(b.R), shade);
    }
  }
  return m;
}

// ───────── Whole-island geometry ─────────

export interface IslandBuildings {
  solid: THREE.BufferGeometry;
  windows: THREE.BufferGeometry;
  paths: THREE.BufferGeometry;
  fires: Vec3[];
  smokes: Vec3[];
  triangles: number;
  buildings: number;
}

export function buildIslandBuildings(def: IslandDef, quality: Quality): IslandBuildings {
  const d = DETAIL[quality];
  const lay = islandLayout(def);
  const out = newBuildOut();
  let n = 0;
  for (const s of lay.settlements) for (const b of s.buildings) { buildBuilding(b, def, d, out); n++; }
  const paths = buildPaths(def, lay.paths);
  return {
    solid: out.solid.toGeometry(), windows: out.windows.toGeometry(), paths: paths.toGeometry(),
    fires: out.fires, smokes: out.smokes.filter((_, i) => i < out.fires.length),
    triangles: out.solid.triangles + out.windows.triangles + paths.triangles, buildings: n,
  };
}

// ───────── Effects: fire, smoke ─────────

let glowTex: THREE.DataTexture | null = null;
/** A soft radial blob (white, alpha falling off), generated without a canvas. */
export function glowTexture(): THREE.DataTexture {
  if (glowTex) return glowTex;
  const N = 32, data = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1, r = Math.min(1, Math.hypot(dx, dy));
    const a = Math.pow(1 - r, 2);
    const i = (y * N + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = 255; data[i + 3] = Math.round(a * 255);
  }
  glowTex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  glowTex.needsUpdate = true;
  return glowTex;
}

interface FxState { fires: THREE.Sprite[]; smoke: { s: THREE.Sprite; base: Vec3; phase: number }[] }

/** Daylight 0..1 from the atmosphere (1 = full day); falls back to day when the atmosphere is off. */
export function currentDaylight(): number {
  const a = (typeof window !== 'undefined' ? (window as unknown as { __ahoyAtmo?: { state?: { daylight?: number } } }).__ahoyAtmo : undefined);
  const d = a?.state?.daylight;
  return typeof d === 'number' && Number.isFinite(d) ? Math.max(0, Math.min(1, d)) : 1;
}

const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

// ───────── The merchant at the stand ─────────

type StandBody = Pick<Character, 'root' | 'setPose' | 'update' | 'dispose'> & { model?: boolean; setLookTarget?(relYaw: number | null, relPitch?: number, distance?: number): void; setLocomotion?(l: Locomotion): void };

/** What a world-model figure does for each pose (its clips: Idle, Walk, Run, LookAround, Attack). Pure. */
export function poseAct(pose: Pose): FolkAct {
  switch (pose) {
    case 'walk': return 'walk';
    case 'run': return 'run';
    case 'wave': case 'trade': case 'cheer': case 'work': return 'look';
    default: return 'idle';
  }
}

/** The merchant's pose: trading at the stand while it is open. Pure. */
export function standPose(open: boolean): Pose { return open ? 'trade' : 'idle'; }

/** The merchant drawn from the merchant world model (Brady), or null while it is not loaded (or cannot load). */
function modelBody(id: string): StandBody | null {
  const fig = createFolk('merchant', hashStr(id, 5));
  if (!fig) return null;
  return { root: fig.root, model: true, setPose: p => fig.setAct(poseAct(p)), update: (dt, t) => fig.update(dt, t), dispose: () => fig.dispose() };
}

/** The merchant appears inside this distance (m) of the camera focus and vanishes beyond the second. */
export const MERCHANT_NEAR = 140, MERCHANT_FAR = 175;

let lanternGeo: THREE.BufferGeometry | null = null, lanternMat: THREE.MeshBasicMaterial | null = null;
function makeLantern(): THREE.Group {
  lanternGeo ??= new THREE.BoxGeometry(0.12, 0.18, 0.12);
  lanternMat ??= new THREE.MeshBasicMaterial({ color: '#ffdf8a' });
  const g = new THREE.Group();
  const body = new THREE.Mesh(lanternGeo, lanternMat); body.userData.skipAutoShadow = true;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: '#ffd27a', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 }));
  glow.scale.setScalar(1.3);
  g.add(body, glow);
  g.position.set(0.34, 0.92, 0.2); // approximate hand height; the characters' hands are not tracked
  return g;
}

/** The merchant who keeps an island's stand: out by day, behind the shutters at night and in a storm. */
export class MerchantStand {
  private char: StandBody | null = null;
  private lantern: THREE.Group | null = null;
  private fade = 1;
  private sky: AtmosphereState | null = null;
  private pose: Pose = 'idle';
  private loco?: NpcLoco;
  private disposed = false;
  private readonly id: string;
  private readonly y: number;
  constructor(private group: THREE.Group, private def: IslandDef, private post: MerchantPost, private quality: Quality) {
    this.id = `${def.id}.merchant`;
    this.y = Math.max(groundY(post.x, post.z), 0.2);
    // The model arrives a moment later (or never): a code-built figure already out is sent home and comes back as the model.
    if (canLoadWorldModels()) void loadWorldModels(['merchant']).then(() => { if (!this.disposed && this.char && !this.char.model) this.remove(); }).catch(() => { /* the code-built merchant stays */ });
  }
  get active(): number { return this.char ? 1 : 0; }
  get out(): boolean { return this.fade > 0.02; }

  update(dt: number, t: number, focus: THREE.Vector3, sky?: AtmosphereState | null): void {
    const first = !this.sky && !!sky;
    this.sky = sky ?? null;
    const r = sky ? merchantRoutine(this.post, sky) : null;
    const present = r ? r.present : true;
    if (first) this.fade = present ? 1 : 0;
    const dist = Math.hypot(this.post.x - focus.x, this.post.z - focus.z);
    if (this.char && dist > MERCHANT_FAR) this.remove();
    if (!this.char && dist < MERCHANT_NEAR && (present || this.fade > 0.02)) this.add();
    this.fade = routineFade(this.fade, present, dt);
    const c = this.char;
    if (!c) return;
    if (!present && this.fade <= 0.02) { this.fade = 0; this.remove(); return; }
    const open = present;
    const pose = standPose(open);
    const e = this.fade * this.fade * (3 - 2 * this.fade);
    c.root.position.set(this.post.x - this.def.x, this.y, this.post.z - this.def.z);
    c.root.rotation.y = this.post.yaw;
    c.root.scale.setScalar(0.001 + 0.999 * e);
    c.root.visible = e > 0.01;
    if (pose !== this.pose) { this.pose = pose; c.setPose(pose); }
    if (c.setLookTarget) {   // the merchant glances toward the player when near (clamped neck turn)
      const dx = focus.x - this.post.x, dz = focus.z - this.post.z, rel = Math.atan2(Math.sin(Math.atan2(dx, dz) - this.post.yaw), Math.cos(Math.atan2(dx, dz) - this.post.yaw));
      c.setLookTarget(rel, 0, Math.hypot(dx, dz));
    }
    (this.loco ??= new NpcLoco((x, z) => Math.max(groundY(x, z), 0.2))).apply(c, this.post.x, this.post.z, this.y, this.post.yaw, 0, dt, 1);
    const wantLamp = !!r && r.lamp;
    if (wantLamp && !this.lantern) { this.lantern = makeLantern(); c.root.add(this.lantern); }
    if (!wantLamp && this.lantern) { this.lantern.removeFromParent(); this.lantern = null; }
    c.update(dt, t);
  }

  private add(): void {
    const char: StandBody = modelBody(this.id) ?? createCharacter({ look: npcLook(this.id, 'merchant'), role: 'merchant', owner: 'merchant', quality: this.quality });
    char.root.position.set(this.post.x - this.def.x, this.y, this.post.z - this.def.z);
    char.root.rotation.y = this.post.yaw;
    char.setPose(this.pose);
    this.group.add(char.root);
    this.char = char;
  }
  private remove(): void {
    this.lantern?.removeFromParent(); this.lantern = null;
    this.char?.dispose(); this.char = null;
  }
  dispose(): void { this.disposed = true; this.remove(); }
  /** Standing height of the merchant (m). */
  static readonly height = CHARACTER_HEIGHT;
}

// ───────── The island's landing layer ─────────

export interface SettlementView {
  group: THREE.Group;
  /** `ctx.sky` runs the merchant's day; `ctx.wind` (unit x/z, strength 0..1) blows the smoke downwind. */
  update(t: number, dt: number, focus: THREE.Vector3, daylight: number, ctx?: { sky?: AtmosphereState | null; wind?: { x: number; z: number; strength: number } }): void;
  /** Materials that darken when it rains (buildings and paths). */
  wetMaterials: THREE.MeshStandardMaterial[];
  dispose(): void;
  stats: { triangles: number; buildings: number; fires: number; smokes: number };
  stand: MerchantStand;
}

/** Build the meshes, effects and merchant of one island (island-local coordinates; the caller positions the group). */
export function buildSettlementView(def: IslandDef, quality: Quality): SettlementView {
  const b = buildIslandBuildings(def, quality);
  const haunted = def.id === HAUNTED_ISLAND;   // Old Hesper's fire burns low and pale blue
  const group = new THREE.Group();
  group.name = `settlements:${def.id}`;

  const solid = new THREE.Mesh(b.solid, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }));
  solid.castShadow = quality !== 'low'; solid.receiveShadow = true; solid.userData.skipAutoShadow = true;
  const winMat = new THREE.MeshBasicMaterial({ vertexColors: true, color: '#3a4a5c' });
  const windows = new THREE.Mesh(b.windows, winMat);
  windows.userData.skipAutoShadow = true;
  const pathMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const solidMat = solid.material as THREE.MeshStandardMaterial;
  applyBuildingDetail(solidMat, quality);   // shared grain / plaster / thatch / shingle detail (a no-op without a canvas)
  const paths = new THREE.Mesh(b.paths, pathMat);
  paths.receiveShadow = true; paths.userData.skipAutoShadow = true;
  group.add(solid, windows, paths);

  const fx: FxState = { fires: [], smoke: [] };
  const tex = glowTexture();
  const fireMat = new THREE.SpriteMaterial({ map: tex, color: haunted ? '#8fd4ff' : '#ff9a3c', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const smokeMat = new THREE.SpriteMaterial({ map: tex, color: '#b9b4ac', transparent: true, depthWrite: false, opacity: 0.35 });
  for (const f of b.fires) {
    const s = new THREE.Sprite(fireMat); s.position.set(f.x, f.y + 0.2, f.z); s.scale.setScalar(2.2); fx.fires.push(s); group.add(s);
  }
  b.smokes.forEach((p, i) => {
    for (let k = 0; k < (quality === 'high' ? 3 : 2); k++) {
      const s = new THREE.Sprite(smokeMat); s.position.set(p.x, p.y, p.z); s.scale.setScalar(0.6); s.visible = false;
      fx.smoke.push({ s, base: p, phase: (k / 3 + i * 0.37) % 1 }); group.add(s);
    }
  });

  const stand = new MerchantStand(group, def, islandLayout(def).settlements[0]!.merchant, quality);
  const dayCol = new THREE.Color('#3a4a5c'), nightCol = new THREE.Color('#ffd27a');
  const world = new THREE.Vector3();
  const away = new THREE.Vector3(1e9, 0, 1e9);
  const stats = { triangles: b.triangles, buildings: b.buildings, fires: b.fires.length, smokes: fx.smoke.length };

  return {
    group, stand, wetMaterials: [solidMat, pathMat],
    stats,
    update(t, dt, focus, daylight, ctx) {
      group.getWorldPosition(world);
      const near = Math.hypot(world.x - focus.x, world.z - focus.z) < def.radius * 3.2;
      if (!near) { stand.update(dt, t, away, ctx?.sky); return; }
      const wind = ctx?.wind ?? { x: 0.8, z: 0.3, strength: 0.3 };
      const night = 1 - smooth(0.12, 0.6, daylight);
      winMat.color.copy(dayCol).lerp(nightCol, night);
      fireMat.opacity = 0.55 + 0.45 * night;
      for (let i = 0; i < fx.fires.length; i++) {
        const s = fx.fires[i]!, f = 0.82 + 0.18 * Math.sin(t * 11 + i * 2.1) * Math.sin(t * 7.3 + i);
        s.scale.setScalar(2.2 * f * (0.8 + 0.5 * night) * (haunted ? 0.42 : 1));
      }
      for (const m of fx.smoke) {
        const k = (t * 0.28 + m.phase) % 1;
        m.s.visible = true;
        // Smoke leans downwind: the stronger the wind, the flatter and longer the plume.
        const lean = 1.4 + 9 * wind.strength;
        m.s.position.set(m.base.x + wind.x * k * lean, m.base.y + k * (4.5 - 2 * wind.strength), m.base.z + wind.z * k * lean);
        m.s.scale.setScalar(0.6 + k * 2.6);
        // Fade in and out: opacity is shared, so shrink instead of fading out per sprite.
        if (k > 0.85) m.s.scale.multiplyScalar((1 - k) / 0.15);
      }
      stand.update(dt, t, focus, ctx?.sky);
    },
    dispose() {
      stand.dispose();
      for (const o of [solid, windows, paths]) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); }
      for (const m of [fireMat, smokeMat]) m.dispose();
      group.removeFromParent();
    },
  };
}

export type { BuildingKind };
