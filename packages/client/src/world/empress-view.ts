// The Moonbound Oracle (the old Blackwing Empress; ids and server logic keep the Empress's names), boss of Whisper Steps: a towering hooded moon sorceress
// (public/models/boss/oracle.glb, built by scripts/build-oracle.mjs from a 740 k-vertex scan: a static statue, no skeleton) floating at the centre of the
// summit cave's arena. Driven only by `isl_boss` messages (the server decides everything; this draws). Mounted by the cave layer.
//   * body: the statue is floated, tilted and swayed in code: a slow bob, a lazy drift, a lean into the drift, a breathing swell, and a robe hem that
//     streams in a vertex-shader ripple (the staff and the body stay rigid). The moon-symbols on her robe and the crescent of her staff glow through an
//     emissive map; her EYES burn pale (two additive sprites on the eye_L / eye_R markers of the model, hidden behind the hood from behind) and a cold rim
//     light outlines her;
//   * lights: ground sigils pulsing at every mark during a telegraph, orbs rising from her hands (hand_L / hand_R markers), hovering, then flying to the
//     marks and bursting at the strike; the nova is a charging core and a spreading shock ring; moon shards (the ranged skill) fly along the crack marks;
//   * STAFF SLAM (staff_slam, her signature): during the telegraph she floats down on the target (sliding from where the server keeps her to a spot where the
//     staff tip, the staff_tip marker, will land on event.landing), rises and leans back with the staff raised and the moonlight gathering, then the staff
//     FALLS and its tip drives into the floor exactly at the strike: a screen shake, a column of moonlight, shock rings, glowing floor cracks, a burst of
//     sparks and a flash of light; she holds the pose, then floats back up and back to her place over the recovery;
//   * defeat: she shudders, the light drains and she dissolves downward into motes.
//   * roaming: the server floats her round the arena (x/z in every message, `pos` events at 5 Hz): BossFollower (boss-motion.ts) glides her there; every
//     effect is drawn at her live position; a successful hit flashes her white for ~0.12 s (no stagger).
// Sizes: EMPRESS_SCALE (empress-motion.ts) is the one knob (the model is built at that size, in metres); the danger radii come from the server.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { caveFloorY, caveRoofY, EMPRESS_ID, type CaveDef, type IslandsRuntimeS2C } from '@ahoy/shared';
import type { Quality } from '../state/store';
import { BossFollower, HitFlash, tookHit } from './boss-motion';
import { arenaAnchors } from './cave-arena';
import { BossFx } from './boss-fx';
import { PALETTES } from './boss-fx-plan';
import { entranceAt, gritTimes, type Entrance } from './boss-entrance-plan';
import { ARENA_WALL_MARGIN, EMPRESS_HEIGHT, EMPRESS_SCALE, SLAM_REST, approach, empressFloat, featherAt, featherFlights, hoverHeight, orbPosition, planBossEvent, shardTimeline, slamRecover, slamWind, smooth01, spikeEnvelope, turnToward, type BossEventLike, type Float, type SlamPose, type V3 } from './empress-motion';

export { EMPRESS_SCALE } from './empress-motion';
export const EMPRESS_URLS: Record<Quality, string> = { low: '/models/boss/oracle-low.glb', medium: '/models/boss/oracle.glb', high: '/models/boss/oracle.glb' };
export const EMPRESS_TIERS: Record<Quality, { motes: number; light: boolean; feathers: number; sparks: number }> = { low: { motes: 14, light: false, feathers: 5, sparks: 24 }, medium: { motes: 36, light: true, feathers: 10, sparks: 56 }, high: { motes: 60, light: true, feathers: 14, sparks: 90 } };
const MAX_SPIKES = 6;
const MAX_ORBS = 8, MAX_SIGILS = 6;
/** The moon's colours: pale silver-blue light, cold violet, and the eyes' icy cyan. */
const MOON = new THREE.Color(0.78, 0.9, 1.0), VIOLET = new THREE.Color(0.55, 0.3, 1.0), AURA = new THREE.Color(0.45, 0.5, 1.0), EYE = new THREE.Color(0.55, 0.92, 1.0);
/** Where the staff's tip is in the model (read from the model's staff_tip marker once loaded; these are the build's values). */
const STAFF_TIP_DEFAULT = new THREE.Vector3(1.17, 0.03, -0.05);
/** The model's pivot (m above its feet): she leans about her middle, not her feet. */
const PIVOT_Y = 3.0;
/** Blows of light shake the camera this hard (0..1 at the viewer): the staff's landing, the wind-up's last fall, her death. */
/** The fraction of her entrance at which she is fully risen and the awakening bursts. */
const INTRO_AWAKEN = 0.82;
const SHAKE_SLAM = 0.95, SHAKE_FALL = 0.3, SHAKE_DEATH = 0.55;

interface Asset { scene: THREE.Object3D; clips: THREE.AnimationClip[] }
const cache = new Map<string, Promise<Asset | null>>();
const canFetch = (): boolean => typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';
export function loadEmpressAsset(q: Quality): Promise<Asset | null> {
  const url = EMPRESS_URLS[q];
  let p = cache.get(url);
  if (!p) {
    p = (async () => {
      if (!canFetch()) return null;
      const res = await fetch(url); if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const g = await new GLTFLoader().parseAsync(await res.arrayBuffer(), '');
      g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) m.frustumCulled = false; });
      return { scene: g.scene, clips: g.animations };
    })().catch(err => { console.warn(`[empress] ${url} failed to load; the Empress will not be drawn.`, err); return null; });
    cache.set(url, p);
  }
  return p;
}

/** Soft round glow (no canvas needed: a data texture). */
function glowTex(): THREE.DataTexture {
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const r = Math.hypot(x - 31.5, y - 31.5) / 32, a = Math.pow(Math.max(0, 1 - r), 2.2); d.set([255, 255, 255, Math.round(a * 255)], (y * n + x) * 4); }
  const t = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); t.needsUpdate = true; return t;
}
const SIGIL_VERT = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const SIGIL_FRAG = `uniform float uK, uT, uA; uniform vec3 uGold, uViolet; varying vec2 vP;
void main(){
  float r = length(vP), ang = atan(vP.y, vP.x);
  float edge = smoothstep(0.88, 1.0, r) * (1. - smoothstep(1.0, 1.06, r));            // the rim: exactly the danger radius
  float ring2 = exp(-pow((r - 0.62 * uK) / 0.04, 2.));
  float spokes = smoothstep(0.55, 0.8, sin(ang * 8. + uT * 1.6)) * smoothstep(0.1, 0.5, r) * (1. - smoothstep(0.55, 0.9, r)) * uK;
  float core = pow(max(0., 1. - r), 2.) * (0.25 + 0.45 * uK);
  float pulse = 0.75 + 0.25 * sin(uT * 9. * (0.5 + uK));
  vec3 col = mix(uGold, uViolet, smoothstep(0.7, 1.0, r));
  float a = (edge * 1.1 + ring2 * 0.8 + spokes * 0.7 + core) * pulse * uA;
  if (r > 1.08 || a < 0.01) discard;
  gl_FragColor = vec4(col * a * 1.6, a);
}`;

const CRACK_FRAG = `uniform float uK, uA; varying vec2 vP;
float hh(float n){ return fract(sin(n * 127.1) * 43758.5453); }
void main(){
  float r = length(vP); if (r > 1.0) discard;
  float cells = 22.0, ang = atan(vP.y, vP.x) / 6.2831853 + 0.5;
  float id = floor(ang * cells), len = 0.35 + 0.65 * hh(id), wob = (hh(id + 7.0) - 0.5) * 0.5;
  float c = fract(ang * cells) - 0.5 + wob * 0.4 * sin(r * 9.0 + id);
  float d = abs(c) * r * (6.2831853 / cells);
  float reach = len * uK;
  float line = smoothstep(0.02 * (1.0 - 0.55 * r) + 0.004, 0.0, d) * (1.0 - smoothstep(reach - 0.18, reach, r)) * step(0.06, r);
  float core = pow(max(0.0, 1.0 - r), 3.0) * 0.55 * (1.0 - 0.5 * uK);
  float ring = exp(-pow((r - uK * 0.95) / 0.035, 2.0)) * (1.0 - uK) * 0.8;
  float a = (line * 1.2 + core + ring) * uA;
  vec3 col = mix(vec3(1.0, 1.0, 1.0), vec3(0.55, 0.62, 1.0), smoothstep(0.0, 0.9, r));
  gl_FragColor = vec4(col * a * 1.7, a);
}`;
const PILLAR_VERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;
const PILLAR_FRAG = `uniform float uA, uT; varying vec2 vUv;
void main(){
  float up = vUv.y;
  float streak = 0.7 + 0.3 * sin(vUv.x * 62.0 + uT * 9.0) * sin(vUv.x * 23.0 - uT * 5.0 + up * 6.0);
  float a = pow(1.0 - up, 1.3) * smoothstep(0.0, 0.04, up) * streak * uA;
  vec3 col = mix(vec3(0.85, 0.95, 1.0), vec3(0.5, 0.4, 1.0), up);
  gl_FragColor = vec4(col * a * 1.6, a);
}`;

interface Orb { sprite: THREE.Sprite; stage: 'off' | 'rise' | 'hold' | 'fly' | 'burst'; u: number; t: number; dur: number; hand: V3; hover: V3; mark: V3; handIdx: 0 | 1 }
interface Sigil { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; r: number; on: boolean; fade: number }
interface Feather { mesh: THREE.Mesh; f: ReturnType<typeof featherFlights>[number] | null; t: number; on: boolean }
interface Spike { mesh: THREE.Mesh; age: number; on: boolean }
interface Burst { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; dur: number; r0: number; r1: number; on: boolean }
interface Crack { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; on: boolean }
interface Pillar { mesh: THREE.Mesh; mat: THREE.ShaderMaterial; t: number; dur: number; on: boolean }
/** The staff slam being played: telegraph (t runs to `seconds`), then the blow (`since` counts from the strike). */
interface Slam { x: number; z: number; radius: number; seconds: number; t: number; since: number; struck: boolean; dx: number; dz: number; yaw: number; contact: number }

export class EmpressView {
  readonly group = new THREE.Group();
  /** Anchor (arena centre, floor level) and her hem height. */
  readonly anchor = new THREE.Vector3();
  readonly hover: number;
  /** The camera shake the world applies (amplitude 0..1 at the viewer); set by the cave layer. */
  shake: ((amp: number) => void) | null = null;
  private floor = 0;
  private asset: THREE.Object3D | null = null;
  /** The static frame (interior metres): every world-space effect lives here. `body` is the part that moves with her (the statue, her aura light, the motes round her). */
  readonly body = new THREE.Group();
  private pivot = new THREE.Group();
  private mats: THREE.MeshStandardMaterial[] = [];
  private owned: { dispose(): void }[] = [];
  /** Shared uniform objects of the body material (every mesh of the statue uses them). */
  private U = { uTime: { value: 0 }, uGlow: { value: 0.55 }, uFlash: { value: 0 }, uRipple: { value: 0.7 }, uRim: { value: 1 }, uVy: { value: 0 }, uDrag: { value: 0 } };
  private marks: Record<string, THREE.Object3D | null> = {};
  private eyeSprites: THREE.Sprite[] = []; private moonSprite: THREE.Sprite | null = null; private tip = STAFF_TIP_DEFAULT.clone();
  private boost = 0; private castK = 0; private castTarget = 0;
  private yaw = 0; private fl: Float = { x: 0, z: 0, y: 0, vx: 0, vz: 0, pitch: 0, roll: 0 };
  private light: THREE.PointLight | null = null; private flash: THREE.PointLight | null = null; private flashK = 0; private crescentLight: THREE.PointLight | null = null;
  private motes: THREE.Points; private moteData: Float32Array; private moteSeed: Float32Array;
  private sparks: THREE.Points; private sparkPos: Float32Array; private sparkCol: Float32Array; private sparkVel: Float32Array; private sparkLife: Float32Array; private sparkMax: Float32Array; private sparkNext = 0;
  private orbs: Orb[] = []; private sigils: Sigil[] = []; private bursts: Burst[] = []; private cracks: Crack[] = []; private pillars: Pillar[] = [];
  private core: THREE.Sprite; private coreK = 0; private coreTarget = 0;
  private dying = -1; private dead = false; private alpha = 1;
  private follow = new BossFollower(); private hitFlash = new HitFlash(0.12); private hp = 1; private hpSeen = false; private moveW = 0;
  private feathers: Feather[] = []; private spikes: Spike[] = [];
  private lastY = 0;
  private slam: Slam | null = null; private pose: SlamPose = { ...SLAM_REST }; private shakeQ: { age: number; peak: number; dur: number }[] = [];
  private unsub: (() => void) | null = null;
  private disposed = false;
  private tmp = new THREE.Vector3(); private tmp2 = new THREE.Vector3();
  /** The shared boss VFX kit (charge-ups, bolts, impacts) and the telegraph being played (for its charge-up). */
  private fx: BossFx; private tele: { attack: string; t: number; seconds: number } | null = null; private volleyAimed = false;
  /** The entrance being played (her rise): clock, eased channels of this frame, the grit still to fall and whether the awakening has fired. */
  private intro: { t: number; seconds: number; u: number; awoke: boolean; grit: number[]; gi: number } | null = null; private entr: Entrance | null = null;
  private glow = glowTex();

  constructor(readonly cave: CaveDef, private quality: Quality, subscribe?: (cb: (m: unknown) => void) => () => void, shake?: (amp: number) => void) {
    this.group.name = 'empress';
    this.shake = shake ?? null;
    const an = arenaAnchors(cave);
    const cx = an?.centre.x ?? cave.arena?.x ?? 0, cz = an?.centre.z ?? cave.arena?.z ?? 0;
    this.floor = an?.centre.y ?? 0;
    const gap = caveRoofY(cave, cx, cz) - this.floor;
    this.hover = hoverHeight(gap);
    this.anchor.set(cx, this.floor, cz); this.follow.place(cx, cz);
    const tier = EMPRESS_TIERS[quality];
    this.fx = new BossFx(quality); this.group.add(this.fx.group);
    this.group.add(this.body); this.body.add(this.pivot);
    // aura, flash and the staff's crescent light; motes
    if (tier.light) {
      this.light = new THREE.PointLight(AURA, 0, 12 * EMPRESS_SCALE, 1.6); this.light.castShadow = false; this.body.add(this.light);
      this.flash = new THREE.PointLight(MOON, 0, 22, 1.6); this.group.add(this.flash);
      this.crescentLight = new THREE.PointLight(MOON, 0, 9, 1.8); this.pivot.add(this.crescentLight);
    }
    const mg = new THREE.BufferGeometry(); this.moteData = new Float32Array(tier.motes * 3); this.moteSeed = new Float32Array(tier.motes * 4);
    for (let i = 0; i < this.moteSeed.length; i++) this.moteSeed[i] = ((Math.sin(i * 12.9898 + 4.1) * 43758.5453) % 1 + 1) % 1;
    mg.setAttribute('position', new THREE.BufferAttribute(this.moteData, 3));
    const mm = new THREE.PointsMaterial({ size: 0.5 * EMPRESS_SCALE, map: this.glow, color: 0xb9c8ff, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    this.motes = new THREE.Points(mg, mm); this.motes.frustumCulled = false; this.body.add(this.motes); this.owned.push(mg, mm);
    // sparks of the staff's landing: a CPU-simulated pool (positions in the group's frame, colours fade to black = invisible in additive blending)
    const ns = tier.sparks; this.sparkPos = new Float32Array(ns * 3).fill(-9999); this.sparkCol = new Float32Array(ns * 3); this.sparkVel = new Float32Array(ns * 3); this.sparkLife = new Float32Array(ns); this.sparkMax = new Float32Array(ns).fill(1);
    const sg0 = new THREE.BufferGeometry(); sg0.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3)); sg0.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    const sm0 = new THREE.PointsMaterial({ size: 0.42, map: this.glow, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
    this.sparks = new THREE.Points(sg0, sm0); this.sparks.frustumCulled = false; this.sparks.renderOrder = 6; this.group.add(this.sparks); this.owned.push(sg0, sm0);
    // glow sprites: orbs and the nova core
    const sm = (c: THREE.Color): THREE.SpriteMaterial => { const m = new THREE.SpriteMaterial({ map: this.glow, color: c, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); this.owned.push(m); return m; };
    for (let i = 0; i < MAX_ORBS; i++) { const s = new THREE.Sprite(sm(MOON)); s.visible = false; this.group.add(s); this.orbs.push({ sprite: s, stage: 'off', u: 0, t: 0, dur: 1, hand: [0, 0, 0], hover: [0, 0, 0], mark: [0, 0, 0], handIdx: 0 }); }
    this.core = new THREE.Sprite(sm(MOON)); this.core.visible = false; this.group.add(this.core);
    // ground sigils (decals on the floor) and burst rings
    const sg = new THREE.PlaneGeometry(2, 2); this.owned.push(sg);
    for (let i = 0; i < MAX_SIGILS; i++) {
      const mat = new THREE.ShaderMaterial({ vertexShader: SIGIL_VERT, fragmentShader: SIGIL_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uK: { value: 0 }, uT: { value: 0 }, uA: { value: 0 }, uGold: { value: MOON }, uViolet: { value: VIOLET } } });
      const mesh = new THREE.Mesh(sg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 4; this.group.add(mesh); this.owned.push(mat);
      this.sigils.push({ mesh, mat, t: 0, dur: 1, r: 2, on: false, fade: 0 });
    }
    const rg = new THREE.RingGeometry(0.9, 1, 64); this.owned.push(rg);
    for (let i = 0; i < MAX_SIGILS + 3; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: MOON, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, opacity: 0 }); this.owned.push(mat);
      const mesh = new THREE.Mesh(rg, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = 5; this.group.add(mesh);
      this.bursts.push({ mesh, mat, t: 0, dur: 0.6, r0: 1, r1: 3, on: false });
    }
    // the staff's landing: glowing floor cracks and a column of moonlight (two of each so a quick second blow never cuts the first short)
    for (let i = 0; i < 2; i++) {
      const cm = new THREE.ShaderMaterial({ vertexShader: SIGIL_VERT, fragmentShader: CRACK_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uK: { value: 0 }, uA: { value: 0 } } });
      const cmesh = new THREE.Mesh(sg, cm); cmesh.rotation.x = -Math.PI / 2; cmesh.visible = false; cmesh.renderOrder = 4; this.group.add(cmesh); this.owned.push(cm);
      this.cracks.push({ mesh: cmesh, mat: cm, t: 0, dur: 1.6, on: false });
    }
    const pg = new THREE.CylinderGeometry(1, 1.35, 1, 28, 1, true); pg.translate(0, 0.5, 0); this.owned.push(pg);
    for (let i = 0; i < 2; i++) {
      const pm = new THREE.ShaderMaterial({ vertexShader: PILLAR_VERT, fragmentShader: PILLAR_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, uniforms: { uA: { value: 0 }, uT: { value: 0 } } });
      const pmesh = new THREE.Mesh(pg, pm); pmesh.visible = false; pmesh.frustumCulled = false; pmesh.renderOrder = 6; this.group.add(pmesh); this.owned.push(pm);
      this.pillars.push({ mesh: pmesh, mat: pm, t: 0, dur: 0.9, on: false });
    }
    {   // moon shards (the ranged skill) and the glowing crystals they leave
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0.7, 0.13, 0, -0.1, 0, 0, -0.7, -0.13, 0, -0.1]), 3)); fg.setIndex([0, 1, 3, 1, 2, 3]); this.owned.push(fg);
      const fm = new THREE.MeshBasicMaterial({ color: 0xcfe4ff, side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }); this.owned.push(fm);
      for (let i = 0; i < tier.feathers; i++) { const mesh = new THREE.Mesh(fg, fm); mesh.visible = false; mesh.frustumCulled = false; this.group.add(mesh); this.feathers.push({ mesh, f: null, t: 0, on: false }); }
      const sg2 = new THREE.ConeGeometry(0.45, 1, 6); sg2.translate(0, 0.5, 0); this.owned.push(sg2);
      const sm2 = new THREE.MeshBasicMaterial({ color: 0x9cc4ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }); this.owned.push(sm2);
      for (let i = 0; i < MAX_SPIKES; i++) { const mesh = new THREE.Mesh(sg2, sm2); mesh.visible = false; mesh.frustumCulled = false; this.group.add(mesh); this.spikes.push({ mesh, age: 0, on: false }); }
    }
    this.group.visible = false;
    if (canFetch()) void this.load();
    this.unsub = subscribe ? subscribe(m => this.onMessage(m)) : null;
  }

  private async load(): Promise<void> {
    const a = await loadEmpressAsset(this.quality);
    if (!a || this.disposed) return;
    const scene = a.scene.clone(true);   // static meshes: clone() shares geometry; the materials are made per instance below
    this.asset = scene;
    const made = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    scene.traverse(o => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      let m = made.get(src);
      if (!m) { m = this.makeMaterial(src); made.set(src, m); this.mats.push(m); }
      mesh.material = m; mesh.castShadow = false; mesh.frustumCulled = false;
    });
    for (const k of ['eye_L', 'eye_R', 'hand_L', 'hand_R', 'staff_tip', 'crescent']) this.marks[k] = scene.getObjectByName(k) ?? null;
    if (this.marks.staff_tip) this.tip.copy(this.marks.staff_tip.position);
    scene.position.y = -PIVOT_Y;   // she leans and tilts about her middle: the pivot group sits PIVOT_Y above her feet
    this.pivot.add(scene);
    // the eyes: two small cores and soft halos, on the model's own eye markers (so they follow every lean), hidden by the hood from behind
    const eyeMat = (c: THREE.Color): THREE.SpriteMaterial => { const m = new THREE.SpriteMaterial({ map: this.glow, color: c, transparent: true, depthWrite: false, depthTest: true, blending: THREE.AdditiveBlending }); this.owned.push(m); return m; };
    for (const k of ['eye_L', 'eye_R'] as const) {
      const at = this.marks[k]; if (!at) continue;
      const halo = new THREE.Sprite(eyeMat(EYE)); halo.scale.setScalar(0.62); halo.position.set(0, 0, 0.05); at.add(halo);
      const core = new THREE.Sprite(eyeMat(new THREE.Color(1, 1, 1))); core.scale.setScalar(0.2); core.position.set(0, 0, 0.07); at.add(core);
      this.eyeSprites.push(halo, core);
    }
    if (this.marks.crescent) { const s = new THREE.Sprite(eyeMat(new THREE.Color(0.7, 0.8, 1.0))); s.scale.setScalar(3.4); s.position.set(0, 0, 0.1); this.marks.crescent.add(s); this.moonSprite = s; }
  }

  /** The statue's material, made lively: the moon-symbols glow through an emissive map, a cold rim, a hit flash, and a robe hem that streams. */
  private makeMaterial(src: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
    const m = src.clone();
    m.emissive = new THREE.Color(0.55, 0.66, 1.0); m.emissiveMap = src.map; m.emissiveIntensity = 1; m.roughness = 0.78; m.metalness = 0;
    const U = this.U;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U); sh.uniforms.uRimColor = { value: new THREE.Color(0.5, 0.6, 1.0) };
      sh.vertexShader = sh.vertexShader
        .replace('void main() {', 'uniform float uTime; uniform float uRipple; uniform float uVy; uniform float uDrag;\nvoid main() {')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          // The cloak in a wind: the robe below the shoulders (the hem most of all) streams downwind in travelling waves, gusts swell and fall, a
          // second slower wave rolls sideways, the hem lifts as it is blown out, and the cloth lags her own motion (trailing when she glides,
          // streaming up when she drops, dragging down when she rises). The staff and the body above the shoulders stay rigid.
          float hang = clamp((4.3 - position.y) / 4.3, 0.0, 1.0);
          float onStaff = (abs(position.x - 1.16) < 0.17 && abs(position.z - (-0.05 + 0.19 * position.y)) < 0.24 && position.y < 4.1) ? 0.0 : 1.0;
          float wv = pow(hang, 1.5) * onStaff * uRipple;
          vec2 wd = normalize(vec2(0.45 * sin(uTime * 0.27) + 0.2 * sin(uTime * 0.71 + 2.0), -1.0));
          vec2 sd = vec2(-wd.y, wd.x);
          float ph = dot(position.xz, wd) * 1.3 - position.y * 0.9;
          float gust = 0.62 + 0.38 * sin(uTime * 0.5 + 1.3) + 0.14 * sin(uTime * 1.7 + position.x * 0.8);
          float wave = 0.55 + 0.45 * sin(uTime * 1.9 - ph * 2.2) + 0.22 * sin(uTime * 3.1 - ph * 4.6 + 1.7) + 0.1 * sin(uTime * 5.3 - ph * 8.0);
          transformed.xz += wd * (wave * gust * 0.5 + uDrag * 0.9) * wv;
          transformed.xz += sd * (sin(uTime * 1.5 + ph * 2.7) * 0.16 + 0.07 * sin(uTime * 3.4 + position.y * 5.0)) * gust * wv;
          transformed.y += (0.2 * wave * gust - 0.07 * sin(uTime * 2.4 - ph * 3.8) - clamp(uVy, -9.0, 9.0) * 0.07) * wv;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('void main() {', 'uniform float uGlow; uniform float uFlash; uniform float uRim; uniform vec3 uRimColor;\nvoid main() {')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          totalEmissiveRadiance *= uGlow;
          totalEmissiveRadiance += vec3(uFlash) + uRimColor * pow(1.0 - clamp(dot(normalize(normal), normalize(vViewPosition)), 0.0, 1.0), 2.4) * 1.1 * uRim;`);
    };
    return m;
  }

  /** Feed an `isl_boss` message (anything else is ignored). */
  onMessage(m: unknown): void {
    const r = m as IslandsRuntimeS2C;
    if (!r || r.t !== 'isl_boss' || r.boss !== EMPRESS_ID) return;
    const frac = r.maxHp > 0 ? r.hp / r.maxHp : 1;
    this.follow.feed(r);
    if (this.follow.snapped) this.body.position.set(this.follow.x, this.body.position.y, this.follow.z);
    if (this.hpSeen && this.dying < 0 && tookHit(this.hp, frac, r.maxHp)) this.hitFlash.trigger();   // a hit: a white flash, no stagger
    this.hp = frac; this.hpSeen = true;
    if (r.event && (r.event as { t?: string }).t !== 'pos') this.handle(r.event as BossEventLike);
  }
  handle(ev: BossEventLike): void {
    const plan = planBossEvent(ev);
    this.group.visible = true;
    if (ev.t === 'telegraph' && ev.attack === 'intro') this.beginIntro(ev.seconds);
    if (ev.t === 'telegraph' && ev.attack !== 'intro') { this.tele = { attack: ev.attack, t: 0, seconds: Math.max(0.3, ev.seconds) }; if (plan.feathers && plan.marks.length) this.aimShards(plan.marks, ev.seconds); }
    else if (ev.t === 'strike' || ev.t === 'defeated') this.tele = null;
    if (ev.t === 'phase') this.fx.impact(this.body.position.x, this.floor + 0.1, this.body.position.z, PALETTES.lunar, 1.8, false);
    if (plan.flapBoost > 0) this.boost = Math.max(this.boost, plan.flapBoost);
    if (plan.cast) this.castTarget = 1;
    for (const s of plan.sigils) this.addSigil(s.x, s.z, s.r, s.seconds, s.hand, s.orb);
    if (plan.slam) this.beginSlam(plan.slam);
    if (plan.nova && !plan.strike) { this.coreTarget = 1; this.nova = { radius: plan.nova.radius, seconds: plan.nova.seconds, t: 0 }; }
    if (plan.slamStrike || (plan.strike && this.slam && !this.slam.struck && plan.marks.length)) this.slamBlow(plan.slamStrike, plan.marks);
    else if (plan.strike && plan.feathers) { if (this.volleyAimed) { this.volleyAimed = false; this.flashK = Math.max(this.flashK, 0.6); this.boost = Math.max(this.boost, 1.2); } else this.featherVolley(plan.marks); }
    else if (plan.strike) this.strike(plan.marks, plan.nova?.radius ?? 0);
    if (plan.defeat && this.dying < 0) { this.dying = 0; this.intro = null; this.entr = null; this.coreTarget = 0; this.slam = null; this.quake(SHAKE_DEATH, 1.4); this.fx.impact(this.body.position.x, this.floor + 0.1, this.body.position.z, PALETTES.lunar, 2.4, false); }
  }
  /** Her entrance: she climbs out of the floor while fading in, the moonlight gathers, grit falls from the roof, and at the awakening a gold-white flash and rings. */
  private beginIntro(seconds: number): void {
    if (this.dying >= 0) return;
    const sec = Math.max(1.2, seconds);
    this.intro = { t: 0, seconds: sec, u: 0, awoke: false, grit: gritTimes(EMPRESS_TIERS[this.quality].sparks > 30 ? 6 : 3, INTRO_AWAKEN), gi: 0 };
    this.entr = entranceAt(0, INTRO_AWAKEN); this.alpha = 0;
    for (const m of this.mats) { m.transparent = true; m.opacity = 0; }
  }
  /** Pale grit shaken loose from the roof over the arena: falls under the sparks' gravity. */
  private dropGrit(n: number): void {
    const len = this.sparkLife.length; if (!len) return;
    let roof = this.floor + 14; try { const r = caveRoofY(this.cave, this.anchor.x, this.anchor.z); if (Number.isFinite(r)) roof = r - 0.3; } catch { /* default */ }
    const R = (this.cave.arena?.r ?? 30) * 0.7;
    for (let k = 0; k < Math.min(n, len); k++) {
      const i = this.sparkNext++ % len, a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * R;
      this.sparkPos[i * 3] = this.anchor.x + Math.cos(a) * d; this.sparkPos[i * 3 + 1] = roof; this.sparkPos[i * 3 + 2] = this.anchor.z + Math.sin(a) * d;
      this.sparkVel[i * 3] = (Math.random() - 0.5) * 0.6; this.sparkVel[i * 3 + 1] = -1 - Math.random() * 2; this.sparkVel[i * 3 + 2] = (Math.random() - 0.5) * 0.6;
      this.sparkLife[i] = this.sparkMax[i] = 0.9 + Math.random() * 0.5;
    }
  }
  private nova: { radius: number; seconds: number; t: number } | null = null;

  private quake(peak: number, dur = 0.8): void { this.shakeQ.push({ age: 0, peak, dur }); }
  /** World position of a marker of the model (falls back to a spot on her body while the model is still loading). */
  private markPos(name: string, out: THREE.Vector3, fb: [number, number, number]): THREE.Vector3 {
    const o = this.marks[name];
    if (o) return o.getWorldPosition(out);
    return out.set(this.body.position.x + fb[0], this.body.position.y + fb[1], this.body.position.z + fb[2]);
  }
  private handPos(i: 0 | 1, out: THREE.Vector3): THREE.Vector3 { return this.markPos(i ? 'hand_R' : 'hand_L', out, [i ? 1.1 : -1.2, 0.6 * EMPRESS_HEIGHT, 0.7]); }
  private addSigil(x: number, z: number, r: number, seconds: number, hand: 0 | 1, orb = true): void {
    const s = this.sigils.find(q => !q.on) ?? this.sigils[0];
    const y = this.floorAt(x, z) + 0.08;
    s.on = true; s.t = 0; s.dur = Math.max(0.3, seconds); s.r = r; s.fade = 1; s.mesh.position.set(x, y, z); s.mesh.scale.setScalar(r * 1.15); s.mesh.visible = true;
    if (!orb) return;
    const o = this.orbs.find(q => q.stage === 'off'); if (!o) return;
    const h = this.handPos(hand, this.tmp);
    o.handIdx = hand; o.hand = [h.x, h.y, h.z]; o.mark = [x, y + 0.5, z];
    const up = 1.1 * EMPRESS_SCALE;
    o.hover = [h.x + (hand ? -1 : 1) * 0.8 * EMPRESS_SCALE, h.y + up, h.z + 0.4];
    o.stage = 'rise'; o.t = 0; o.dur = Math.max(0.35, seconds * 0.55); o.sprite.visible = true;
  }
  private floorAt(x: number, z: number): number {
    try { const y = caveFloorY(this.cave, x, z); return Number.isFinite(y) ? y : this.anchor.y; } catch { return this.anchor.y; }
  }

  // ───────── the staff slam ─────────
  /** Telegraph: remember where the staff must land and where she must float to for its tip to be exactly there when it falls. */
  private beginSlam(p: { x: number; z: number; radius: number; seconds: number }): void {
    const g = this.body.position;
    const yaw = Math.atan2(p.x - g.x, p.z - g.z);
    // the pose at the blow leans forward by this much; the tip (right of her, a hair behind) swings with it
    const pitchC = slamWind(p.seconds, p.seconds).pitch, v = this.tip, vy = v.y - PIVOT_Y;
    const tipFwd = vy * Math.sin(pitchC) + v.z * Math.cos(pitchC), tipY = vy * Math.cos(pitchC) - v.z * Math.sin(pitchC);
    const right = { x: Math.cos(yaw), z: -Math.sin(yaw) }, fwd = { x: Math.sin(yaw), z: Math.cos(yaw) };
    const bx = p.x - right.x * v.x - fwd.x * tipFwd, bz = p.z - right.z * v.x - fwd.z * tipFwd;
    this.slam = { x: p.x, z: p.z, radius: p.radius, seconds: p.seconds, t: 0, since: 0, struck: false, dx: bx - this.follow.x, dz: bz - this.follow.z, yaw, contact: tipY };
    this.coreTarget = 0; this.nova = null;
  }
  /** The blow: the staff is in the floor at the landing. Shake, light, shock rings, cracks, a pillar of moonlight and a spray of sparks. */
  private slamBlow(land: { x: number; z: number; radius: number } | null, marks: { x: number; z: number }[]): void {
    const L = land ?? (this.slam ? { x: this.slam.x, z: this.slam.z, radius: this.slam.radius } : null);
    if (this.slam) { this.slam.struck = true; this.slam.since = 0; } else if (L) this.slam = { x: L.x, z: L.z, radius: L.radius, seconds: 0, t: 0, since: 0, struck: true, dx: 0, dz: 0, yaw: this.yaw, contact: 0 };
    for (const m of marks) this.burstAt(m.x, this.floorAt(m.x, m.z) + 0.1, m.z, 2.2, 0.45);
    if (!L) return;
    const y = this.floorAt(L.x, L.z);
    this.burstAt(L.x, y + 0.12, L.z, L.radius * 1.15, 0.7); this.burstAt(L.x, y + 0.14, L.z, L.radius * 0.7, 0.45);
    const c = this.cracks.find(q => !q.on) ?? this.cracks[0]; c.on = true; c.t = 0; c.dur = 2.0; c.mesh.position.set(L.x, y + 0.1, L.z); c.mesh.scale.setScalar(L.radius * 1.05); c.mesh.visible = true;
    const p = this.pillars.find(q => !q.on) ?? this.pillars[0]; p.on = true; p.t = 0; p.dur = 0.95; p.mesh.position.set(L.x, y, L.z); p.mesh.visible = true;
    this.emitSparks(L.x, y + 0.2, L.z, L.radius);
    this.fx.impact(L.x, y, L.z, PALETTES.moon, 2.2);
    for (const m of marks) this.fx.impact(m.x, this.floorAt(m.x, m.z), m.z, PALETTES.lunar, 0.8);
    this.flashK = 1.6; this.U.uFlash.value = Math.max(this.U.uFlash.value, 0.25);
    if (this.flash) this.flash.position.set(L.x, y + 3, L.z);
    this.quake(SHAKE_SLAM, 1.05);
  }
  private emitSparks(x: number, y: number, z: number, radius: number): void {
    const n = this.sparkLife.length;
    for (let k = 0; k < n; k++) {
      const i = this.sparkNext++ % n, a = Math.random() * Math.PI * 2, out = (0.15 + 0.85 * Math.random()) * radius * 0.9;
      this.sparkPos[i * 3] = x + Math.cos(a) * 0.6; this.sparkPos[i * 3 + 1] = y; this.sparkPos[i * 3 + 2] = z + Math.sin(a) * 0.6;
      this.sparkVel[i * 3] = Math.cos(a) * out * 1.4; this.sparkVel[i * 3 + 1] = 5 + Math.random() * 11; this.sparkVel[i * 3 + 2] = Math.sin(a) * out * 1.4;
      this.sparkLife[i] = this.sparkMax[i] = 0.7 + Math.random() * 0.8;
    }
  }
  private updateSparks(dt: number): void {
    const n = this.sparkLife.length;
    for (let i = 0; i < n; i++) {
      if (this.sparkLife[i] <= 0) continue;
      this.sparkLife[i] -= dt;
      if (this.sparkLife[i] <= 0) { this.sparkPos[i * 3 + 1] = -9999; this.sparkCol[i * 3] = this.sparkCol[i * 3 + 1] = this.sparkCol[i * 3 + 2] = 0; continue; }
      this.sparkVel[i * 3 + 1] -= 17 * dt;
      for (let c = 0; c < 3; c++) this.sparkPos[i * 3 + c] += this.sparkVel[i * 3 + c] * dt;
      const k = this.sparkLife[i] / this.sparkMax[i];
      this.sparkCol[i * 3] = 0.75 * k; this.sparkCol[i * 3 + 1] = 0.88 * k; this.sparkCol[i * 3 + 2] = 1.0 * k;
    }
    (this.sparks.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true; (this.sparks.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
  }

  /** The volley: moon shards leave her staff, fly along the crack lines and stand as crystals on the marks. */
  private featherVolley(marks: { x: number; z: number }[]): void {
    const g = this.body.position, launch: V3 = [g.x + Math.sin(this.yaw) * 1.2 * EMPRESS_SCALE, g.y + 0.55 * EMPRESS_HEIGHT, g.z + Math.cos(this.yaw) * 1.2 * EMPRESS_SCALE];
    const flights = featherFlights({ x: g.x, z: g.z }, launch, marks, this.floor);
    flights.forEach((f, i) => { const fe = this.feathers.find(q => !q.on) ?? this.feathers[i % Math.max(1, this.feathers.length)]; if (!fe) return; fe.on = true; fe.f = f; fe.t = -f.delay; fe.mesh.visible = false; });
    this.flashK = Math.max(this.flashK, 0.6); this.boost = Math.max(this.boost, 1.2); this.castTarget = 1;
  }
  /** Telegraph of the volley: gold-white moon shards leave the crescent during the wind-up and land on the marks exactly at the strike. */
  private aimShards(marks: { x: number; z: number }[], seconds: number): void {
    const c = this.markPos('crescent', this.tmp2, [0, 0.6 * EMPRESS_HEIGHT, 0.8 * EMPRESS_SCALE]), from: V3 = [c.x, c.y, c.z], tl = shardTimeline(seconds, marks.length);
    marks.forEach((m, i) => {
      const y = this.floorAt(m.x, m.z);
      this.fx.bolt(from, [m.x, y + 0.4, m.z], { dur: tl[i].dur, delay: tl[i].delay, arc: 1.4 + 0.5 * (i % 2), palette: PALETTES.moon, size: 0.55, power: 0.7, onLand: (x, _y, z) => this.feathersLand(x, y, z) });
    });
    this.volleyAimed = true; this.castTarget = 1;
  }
  private feathersLand(x: number, y: number, z: number): void {
    const sp = this.spikes.find(q => !q.on); if (sp) { sp.on = true; sp.age = 0; sp.mesh.position.set(x, y - 0.1, z); sp.mesh.rotation.set(0, (x * 7.3 + z * 3.1) % 6.28, 0); sp.mesh.visible = true; }
    this.burstAt(x, y + 0.1, z, 1.6, 0.45);
  }
  private strike(marks: { x: number; z: number }[], novaR: number): void {
    marks.forEach((m, k) => {
      const o = this.orbs.find(q => q.mark[0] === m.x && q.mark[2] === m.z && (q.stage === 'rise' || q.stage === 'hold')) ?? this.orbs.find(q => q.stage === 'rise' || q.stage === 'hold');
      if (o) { o.stage = 'fly'; o.t = 0; o.dur = 0.28 + 0.03 * (k % 3); }
      else this.burstAt(m.x, this.floor + 0.1, m.z, 2.2, 0.5);
    });
    if (novaR > 0) { this.burstAt(this.body.position.x, this.floor + 0.12, this.body.position.z, novaR, 0.9); this.flashK = 1.2; this.coreTarget = 0; this.nova = null; this.quake(0.45, 0.7); this.fx.impact(this.body.position.x, this.floor + 0.1, this.body.position.z, PALETTES.lunar, 2.4); }
    this.castTarget = 0;
  }
  private burstAt(x: number, y: number, z: number, r: number, dur: number): void {
    const b = this.bursts.find(q => !q.on); if (!b) return;
    b.on = true; b.t = 0; b.dur = dur; b.r0 = r * 0.2; b.r1 = r; b.mesh.position.set(x, y, z); b.mesh.visible = true; this.flashK = Math.max(this.flashK, 0.8);
    if (this.flash) this.flash.position.set(x, y + 1.5, z);
  }

  /** Per frame while the cave is shown. `players` = positions of the players near the arena (the nearest one is faced). */
  update(t: number, dt: number, own: { x: number; z: number } | null, camera: THREE.Camera, daylight = 0): void {
    if (this.disposed || this.dead) return;
    void daylight;
    const g = this.body;
    // roaming: glide to the server's position, float over the floor there (hem under the roof there), face the heading
    if (this.dying < 0) this.follow.update(dt, 3.5);
    const fx = this.follow.x, fz = this.follow.z;
    this.floor += (this.floorAt(fx, fz) - this.floor) * Math.min(1, dt * 6);
    this.moveW += ((this.dying < 0 ? Math.min(1, this.follow.speed / 3.5) : 0) - this.moveW) * Math.min(1, dt * 4);
    // the staff slam's pose (telegraph: floating down, rising, leaning back, the fall; after the blow: holding, then floating back)
    // the entrance: eased rise / fade / eyes / glow / shake of this frame (see boss-entrance-plan.ts)
    const I = this.intro; let E: Entrance | null = null;
    if (I) {
      I.t += dt; I.u = Math.min(1, I.t / I.seconds); E = this.entr = entranceAt(I.u, INTRO_AWAKEN); this.alpha = E.fade;
      for (const m of this.mats) m.opacity = this.alpha;
      if (I.u >= 1) { this.intro = null; this.entr = null; this.alpha = 1; for (const m of this.mats) { m.opacity = 1; m.transparent = false; } }
    }
    const sl = this.slam;
    if (sl) {
      if (!sl.struck) { sl.t += dt; this.pose = slamWind(Math.min(sl.t, sl.seconds), sl.seconds); }
      else { sl.since += dt; this.pose = slamRecover(sl.since); }
      if (sl.struck && sl.since > 2.6) { this.slam = null; this.pose = { ...SLAM_REST }; }
    } else this.pose = { ...SLAM_REST };
    const P = this.pose, calm = sl ? 0.25 : 1;
    empressFloat(t, 1.6, this.fl);
    const shudder = this.dying >= 0 ? Math.sin(t * 38) * 0.18 * Math.max(0, 1 - this.dying / 1.2) : 0;
    const sink = this.dying >= 0 ? smooth01((this.dying - 0.8) / 3.2) * (this.hover + 0.4 * EMPRESS_HEIGHT) : 0;
    let hem = this.floor + this.hover;
    try { hem = Math.max(this.floor + 0.5, Math.min(hem, caveRoofY(this.cave, fx, fz) - EMPRESS_HEIGHT - 1.5)); } catch { /* no roof data: keep the default hover */ }
    const restY = hem + this.fl.y * calm;
    let lift = P.lift;
    if (sl && lift < 0) {   // negative = falling toward the floor: -2 means the staff's tip is in it
      const contactPivotY = this.floor + 0.03 - sl.contact, contactLift = contactPivotY - (restY + PIVOT_Y);
      lift = (lift / -2.0) * contactLift;
    }
    const sx = sl ? sl.dx * P.slide : 0, sz = sl ? sl.dz * P.slide : 0;
    g.position.set(fx + this.fl.x * calm + shudder + sx, restY + lift - sink - (E ? (1 - E.rise) * (this.hover + 0.6 * EMPRESS_HEIGHT) : 0), fz + this.fl.z * calm + shudder * 0.7 + sz);
    if (this.dying < 0 && sl) this.yaw = turnToward(this.yaw, sl.yaw, 4, dt);
    else if (this.dying < 0 && this.follow.wanted !== null) this.yaw = this.follow.yaw;
    else if (own) this.yaw = turnToward(this.yaw, Math.atan2(own.x - g.position.x, own.z - g.position.z), 0.9, dt);
    g.rotation.set(0, 0, 0);
    // the body leans about her middle: PIVOT_Y above the group's (feet) origin
    this.pivot.position.y = PIVOT_Y;
    const breathe = 1 + 0.006 * Math.sin(t * 1.9);
    this.pivot.scale.setScalar(breathe);
    this.pivot.rotation.set((this.fl.pitch + 0.2 * this.moveW) * calm + P.pitch - 0.05 * this.castK, this.yaw, this.fl.roll * calm + P.roll, 'YXZ');
    // casting (orbs / shards): a lift of the head and a flare of the moon
    this.boost = Math.max(0, this.boost - dt);
    this.castK = approach(this.castK, this.castTarget, this.castTarget > this.castK ? 2.2 : 1.4, dt);
    if (this.castTarget === 1 && this.castK > 0.98 && this.boost <= 0) this.castTarget = 0;
    // material: glow, ripple, rim, hit flash
    this.U.uTime.value = t;
    const k = this.dying < 0 ? this.hitFlash.update(dt) : 0;
    const glow = (P.glow + 0.9 * this.castK) * (0.92 + 0.08 * Math.sin(t * 2.3)) * this.alpha * (E ? E.glow : 1);
    this.U.uGlow.value = glow;
    this.U.uRipple.value = P.ripple + 0.35 * this.moveW + 0.3 * this.castK;
    this.U.uDrag.value = this.moveW;
    this.U.uVy.value += ((g.position.y - this.lastY) / Math.max(1e-3, dt) - this.U.uVy.value) * Math.min(1, dt * 6); this.lastY = g.position.y;
    this.U.uFlash.value = Math.max(this.U.uFlash.value - dt * 2.2, 0) + 0.9 * k;
    this.U.uRim.value = this.alpha * (1 + 1.2 * k + 0.6 * P.charge);
    // death: dissolve
    if (this.dying >= 0) {
      this.dying += dt;
      this.alpha = 1 - smooth01((this.dying - 0.9) / 3.0);
      for (const m of this.mats) { m.transparent = true; m.opacity = this.alpha; }
      this.hitFlash.update(dt);
      if (this.dying > 4.2) { this.dead = true; this.group.visible = false; if (this.light) this.light.intensity = 0; if (this.crescentLight) this.crescentLight.intensity = 0; return; }
    }
    // the eyes burn: a steady pale fire that flares with every attack and flickers a little
    const eyeK = (0.85 + 0.12 * Math.sin(t * 3.1) + 0.05 * Math.sin(t * 11.3)) * (0.8 + 0.5 * this.castK + 0.7 * P.charge + 0.4 * Math.min(1, P.glow - 0.55)) * this.alpha;
    this.eyeSprites.forEach((s, i) => { const m = s.material as THREE.SpriteMaterial; m.opacity = Math.min(1, eyeK) * (i % 2 ? 1 : 0.85) * (E ? E.eye : 1); s.scale.setScalar((i % 2 ? 0.2 : 0.62) * (0.9 + 0.35 * eyeK)); });
    if (this.moonSprite) { (this.moonSprite.material as THREE.SpriteMaterial).opacity = Math.min(1, (0.35 + 0.3 * P.glow + 0.5 * this.castK + 0.5 * P.charge) * this.alpha); this.moonSprite.scale.setScalar(3.0 + 1.4 * P.charge + 0.5 * this.castK + 0.15 * Math.sin(t * 2.2)); }
    // aura light + the staff's crescent light + motes
    const pulse = 0.85 + 0.15 * Math.sin(t * 1.7);
    if (this.light) { this.light.position.set(0, 0.55 * EMPRESS_HEIGHT, 0.6); this.light.intensity = (14 + 8 * this.castK + 10 * P.charge) * pulse * this.alpha * (1 + 0.8 * this.coreK); this.light.distance = 12 * EMPRESS_SCALE; }
    if (this.crescentLight && this.marks.crescent) { const c = this.crescentLight; c.position.copy(this.marks.crescent.position); c.position.y -= PIVOT_Y; c.position.z += 0.9; c.intensity = (5 + 14 * P.charge + 7 * this.castK + 30 * Math.exp(-(sl?.struck ? sl.since : 9) * 3)) * this.alpha; }
    this.updateMotes(t, dt);
    this.updateFx(t, dt, camera);
    // camera shake: the loudest living quake
    let amp = 0; for (const q of this.shakeQ) { q.age += dt; amp = Math.max(amp, q.age < q.dur ? q.peak * (1 - q.age / q.dur) ** 2 : 0); }
    this.shakeQ = this.shakeQ.filter(q => q.age < q.dur);
    if (E) amp = Math.max(amp, E.shake * 0.8);
    if (sl && !sl.struck && P.charge < 0.02 && sl.t > sl.seconds * 0.9 && sl.t - dt <= sl.seconds * 0.9) this.quake(SHAKE_FALL, 0.4);   // the rumble of the fall
    if (amp > 0.005) this.shake?.(amp);
  }

  private updateMotes(t: number, dt: number): void {
    const n = this.moteData.length / 3, S = this.moteSeed, R = 1.2 * EMPRESS_SCALE;
    for (let i = 0; i < n; i++) {
      const life = ((t * (0.05 + 0.05 * S[i * 4]) + S[i * 4 + 1]) % 1), a = S[i * 4 + 2] * 6.28 + t * (0.3 + 0.4 * S[i * 4 + 3]);
      const rad = R * (0.6 + 1.4 * S[i * 4 + 3]) * (0.7 + 0.5 * life);
      this.moteData[i * 3] = Math.cos(a) * rad; this.moteData[i * 3 + 2] = Math.sin(a) * rad * 0.8;
      this.moteData[i * 3 + 1] = (0.1 + 1.05 * life) * EMPRESS_HEIGHT * (this.dying >= 0 ? 1 - 0.8 * smooth01(this.dying / 3) : 1) - (this.dying >= 0 ? this.dying * 0.2 : 0);
    }
    (this.motes.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    (this.motes.material as THREE.PointsMaterial).opacity = (0.55 + 0.25 * this.castK + 0.2 * this.pose.charge) * (this.dying >= 0 ? 0.4 + 0.6 * smooth01(this.dying / 1.5) * (1 - smooth01((this.dying - 3) / 1.2)) : 1);
    void dt;
  }

  private updateFx(t: number, dt: number, camera: THREE.Camera): void {
    void camera;
    // sigils: grow and pulse for the telegraph, hold, then fade when the strike has passed
    for (const s of this.sigils) {
      if (!s.on) continue;
      s.t += dt;
      const k = Math.min(1, s.t / s.dur);
      s.mat.uniforms.uK.value = smooth01(k); s.mat.uniforms.uT.value = t;
      const over = s.t - s.dur;
      s.mat.uniforms.uA.value = Math.min(1, s.t / 0.2) * (over > 0.25 ? Math.max(0, 1 - (over - 0.25) / 0.4) : 1);
      if (over > 0.7) { s.on = false; s.mesh.visible = false; }
    }
    // the landing's cracks and the pillar of moonlight
    for (const c of this.cracks) {
      if (!c.on) continue;
      c.t += dt; const k = c.t / c.dur;
      if (k >= 1) { c.on = false; c.mesh.visible = false; continue; }
      c.mat.uniforms.uK.value = 1 - Math.pow(1 - Math.min(1, c.t / 0.28), 3); c.mat.uniforms.uA.value = k < 0.3 ? 1 : Math.max(0, 1 - (k - 0.3) / 0.7);
    }
    for (const p of this.pillars) {
      if (!p.on) continue;
      p.t += dt; const k = p.t / p.dur;
      if (k >= 1) { p.on = false; p.mesh.visible = false; continue; }
      const w = 0.55 + 0.45 * Math.min(1, p.t / 0.12), r = (this.slam?.radius ?? 6) * 0.2 * w * (1 - 0.35 * k);
      p.mesh.scale.set(r, 18 * Math.min(1, p.t / 0.08), r);
      p.mat.uniforms.uA.value = (1 - k) * (1 - k); p.mat.uniforms.uT.value = t;
    }
    this.updateSparks(dt);
    // orbs
    for (const o of this.orbs) {
      if (o.stage === 'off') continue;
      o.t += dt;
      let u = o.t / o.dur;
      if (o.stage === 'rise') { const h = this.handPos(o.handIdx, this.tmp); o.hand = [h.x, h.y, h.z]; if (u >= 1) { o.stage = 'hold'; o.t = 0; u = 0; } }
      if (o.stage === 'fly' && u >= 1) { this.fx.impact(o.mark[0], this.floorAt(o.mark[0], o.mark[2]), o.mark[2], PALETTES.lunar, 0.9); this.burstAt(o.mark[0], o.mark[1] - 0.4, o.mark[2], 2.2, 0.5); o.stage = 'off'; o.sprite.visible = false; continue; }
      if (o.stage === 'hold' && o.t > 6) { o.stage = 'off'; o.sprite.visible = false; continue; }
      const p = orbPosition(o.stage === 'fly' ? 'fly' : o.stage === 'hold' ? 'hold' : 'rise', o.stage === 'hold' ? 0 : u, o.hand, o.hover, o.mark, o.t);
      o.sprite.position.set(p[0], p[1], p[2]);
      const grow = o.stage === 'rise' ? 0.4 + 0.6 * smooth01(u) : 1;
      o.sprite.scale.setScalar((1.1 + 0.2 * Math.sin(t * 9 + o.handIdx)) * EMPRESS_SCALE * grow * (o.stage === 'fly' ? 0.8 : 1));
      (o.sprite.material as THREE.SpriteMaterial).opacity = this.alpha;
    }
    // nova core and bursts
    this.coreK = approach(this.coreK, this.coreTarget, this.coreTarget > this.coreK ? 1 / Math.max(0.5, this.nova?.seconds ?? 1.5) : 2.5, dt);
    this.core.visible = this.coreK > 0.01;
    if (this.core.visible) {
      const c = this.markPos('crescent', this.tmp, [0, 0.6 * EMPRESS_HEIGHT, 0.8 * EMPRESS_SCALE]);
      this.core.position.copy(c); this.core.scale.setScalar((0.8 + 4.5 * this.coreK) * EMPRESS_SCALE * (1 + 0.08 * Math.sin(t * 20)));
      (this.core.material as THREE.SpriteMaterial).opacity = Math.min(1, this.coreK * 1.2);
    }
    if (this.nova) { this.nova.t += dt; if (this.nova.t < this.nova.seconds + 0.2) this.drawNovaWarning(); }
    for (const b of this.bursts) {
      if (!b.on || b.dur > 1e8) continue;
      b.t += dt; const k = b.t / b.dur;
      if (k >= 1) { b.on = false; b.mesh.visible = false; continue; }
      b.mesh.scale.setScalar(b.r0 + (b.r1 - b.r0) * (1 - Math.pow(1 - k, 2.2)));
      b.mat.opacity = (1 - k) * 0.95; b.mat.color.copy(MOON).lerp(VIOLET, k);
    }
    // shards in flight, then the crystals they leave
    for (const fe of this.feathers) {
      if (!fe.on || !fe.f) continue;
      fe.t += dt;
      if (fe.t < 0) continue;
      const u = fe.t / fe.f.dur;
      if (u >= 1) { fe.on = false; fe.mesh.visible = false; this.feathersLand(fe.f.to[0], this.floor, fe.f.to[2]); continue; }
      const p = featherAt(fe.f, u), q = featherAt(fe.f, Math.min(1, u + 0.05));
      fe.mesh.visible = true; fe.mesh.position.set(p[0], p[1], p[2]); fe.mesh.lookAt(q[0], q[1], q[2]); fe.mesh.rotateZ(u * 9); fe.mesh.scale.setScalar(EMPRESS_SCALE * 1.5);
    }
    for (const sp of this.spikes) {
      if (!sp.on) continue;
      sp.age += dt; const e = spikeEnvelope(sp.age);
      if (sp.age > 1) { sp.on = false; sp.mesh.visible = false; continue; }
      sp.mesh.scale.set(EMPRESS_SCALE * 0.9, Math.max(0.01, e * 2.4 * EMPRESS_SCALE), EMPRESS_SCALE * 0.9);
    }
    // gold-white charge-ups while she gathers: hands for orbs and rings, the crescent for the volley, the nova and the slam
    const T = this.tele;
    if (T) {
      T.t += dt;
      const k = Math.min(1, T.t / T.seconds);
      if (T.attack === 'light_orbs' || T.attack === 'light_volley') { for (const i of [0, 1] as const) { const h = this.handPos(i, this.tmp); this.fx.charge(i, h.x, h.y + 0.3, h.z, k, PALETTES.lunar, 2.4); } }
      else {
        const c = this.markPos('crescent', this.tmp, [0, 0.6 * EMPRESS_HEIGHT, 0.8 * EMPRESS_SCALE]);
        this.fx.charge(0, c.x, c.y, c.z, T.attack === 'staff_slam' ? Math.max(0, (k - 0.35) / 0.65) : k, PALETTES.moon, T.attack === 'radiant_nova' ? 5 : 3.2);
      }
      if (T.t > T.seconds + 0.6) this.tele = null;
    }
    const IN = this.intro, EN = this.entr;
    if (IN && EN) {
      const bp = this.body.position, c = this.markPos('crescent', this.tmp, [0, 0.6 * EMPRESS_HEIGHT, 0.8 * EMPRESS_SCALE]);
      this.fx.charge(0, c.x, c.y, c.z, EN.charge, PALETTES.moon, 4.4);
      this.fx.charge(1, bp.x, bp.y + PIVOT_Y, bp.z, EN.charge, PALETTES.lunar, 6);
      const tierSp = EMPRESS_TIERS[this.quality].sparks;
      while (IN.gi < IN.grit.length && IN.u >= IN.grit[IN.gi]!) { IN.gi++; this.dropGrit(Math.max(3, Math.min(14, tierSp >> 3))); }
      if (!IN.awoke && IN.u >= INTRO_AWAKEN) {
        IN.awoke = true;
        this.fx.impact(bp.x, this.floor + 0.1, bp.z, PALETTES.lunar, 2.4); this.fx.impact(c.x, c.y, c.z, PALETTES.moon, 1.2, false);
        this.burstAt(bp.x, this.floor + 0.12, bp.z, 9, 0.9); this.burstAt(bp.x, this.floor + 0.14, bp.z, 5, 0.6);
        this.flashK = 1.6; this.boost = Math.max(this.boost, 2); this.castTarget = 1; this.quake(0.5, 1.1); this.dropGrit(Math.max(6, Math.min(24, tierSp >> 2)));
      }
    }
    this.fx.update(dt);
    // the shared flash light
    this.flashK = approach(this.flashK, 0, 3, dt);
    if (this.flash) this.flash.intensity = this.flashK * 60;
  }
  /** The nova's danger zone while it charges: a thin growing ring on the floor round her. */
  private drawNovaWarning(): void {
    const n = this.nova!, b = this.bursts[this.bursts.length - 1];
    b.on = true; b.dur = 1e9; b.t = 0; b.mesh.visible = true; b.mesh.position.set(this.body.position.x, this.floor + 0.12, this.body.position.z);
    const k = smooth01(n.t / Math.max(0.1, n.seconds));
    b.mesh.scale.setScalar(n.radius * (0.3 + 0.7 * k)); b.mat.opacity = 0.25 + 0.45 * k; b.mat.color.copy(VIOLET).lerp(MOON, k);
  }

  /** The horizontal reach of her from the arena centre (the staff held out to the side while she floats and slams) and the drift: must stay inside the arena. */
  static wingReach(): number { return 6 + 4 /* drift */; }
  static fitsArena(radius: number): boolean { return EmpressView.wingReach() + ARENA_WALL_MARGIN <= radius; }

  dispose(): void {
    this.disposed = true;
    this.unsub?.(); this.unsub = null;
    for (const m of this.mats) m.dispose();
    for (const o of this.owned) o.dispose();
    this.fx.dispose();
    this.glow.dispose();
    this.group.removeFromParent();
  }
}
