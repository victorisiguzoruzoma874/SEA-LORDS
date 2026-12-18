// World models: the villagers, creatures, animals, houses, landmark trees and props made from incoming-models/ by
// tools/models/optimize-models.mjs (files in public/models/world/). Each GLB is fetched and prepared ONCE; every use is a
// cheap clone that shares geometry and materials (rigged models get their own skeleton and animation mixer).
//
// The files keep whatever units and origin their author used. `prepare` measures the model and wraps it so that, for
// every model: feet on y = 0, centred on the origin in x / z, facing +Z, and exactly `size` metres along `fit`.
// Everything here is OPTIONAL at run time: in Node (tests, the server) and where a file fails to load, callers keep
// their code-built shapes, so nothing here may throw into the render loop.
import { LOCOMOTION_CLIPS, fadeFor, phaseMatchedTime } from './anim-blend';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';

export interface WorldModelDef {
  /** Path under the client's public folder. */
  path: string;
  /** Metres along `fit` after scaling. */
  size: number;
  /** Which measure `size` sets: the model's height (default), or its longest horizontal side. */
  fit?: 'height' | 'length';
  /** Rotation about Y (radians) that turns the file's front to +Z. */
  yaw?: number;
  /** Skinned, with clips (Idle, Walk, Run, LookAround, WalkLook and, for characters, Attack). */
  rigged?: boolean;
  /** Extra height above the ground (metres, after scaling). Negative sinks roots / foundations into the ground. */
  lift?: number;
  /** Brightens the base colour (the rigged characters' textures are painted dark for a moodier renderer). */
  gain?: number;
  /** Cut-out foliage: drawn two-sided. */
  foliage?: boolean;
  /** Bone whose rest position (x / z) is the model's origin instead of the middle of its bounds: a figure holding a sword and shield in a T-pose is lopsided, its hips are not. */
  anchor?: string;
}

const C = '/models/world/characters/', K = '/models/world/creatures/', A = '/models/world/animals/', B = '/models/world/buildings/', T = '/models/world/trees/';

/** Every model the game draws through this library. Sizes are the game's, not the files'. */
export const WORLD_MODELS = {
  // Rigged people (villagers, fishermen, guards) and the two rigged folk that are not human. Heights match the game's
  // characters, which stand 2.1 m (characters/index.ts CHARACTER_HEIGHT: drawn a little large to read from the helm).
  crimson_pirate: { path: C + 'crimson_pirate.glb', size: 2.1, rigged: true },
  dwarf_runesmith: { path: C + 'dwarf_runesmith.glb', size: 1.6, rigged: true },
  goblin_scavenger: { path: C + 'goblin_scavenger.glb', size: 1.4, rigged: true },
  bounty_hunter: { path: C + 'bounty_hunter.glb', size: 2.12, rigged: true },
  harbour_cutthroat: { path: C + 'harbour_cutthroat.glb', size: 2.08, rigged: true },
  crimson_warlord: { path: C + 'crimson_warlord.glb', size: 2.25, rigged: true },
  minotaur: { path: C + 'minotaur.glb', size: 2.9, rigged: true },
  mercenary_captain: { path: C + 'mercenary_captain.glb', size: 2.15, rigged: true },
  sellsword: { path: C + 'sellsword.glb', size: 2.05, rigged: true },
  // The Paladin (Mixamo "Paladin J Nordstrom", sword and shield): every hostile NPC on a ship and the guardian of the Whisper Steps summit. Twenty-six clips
  // (characters/paladin-motion.ts maps poses to them), made by tools/models/build-paladin.mjs from the Mixamo FBX set.
  paladin: { path: C + 'paladin.glb', size: 2.1, rigged: true, anchor: 'mixamorigHips' },
  // The Void Pirate (Mixamo "VoidPirate", hooded, cloaked): the NPC sailors of the player's own ship. Its own Kneel / Working On Device clips make the repair
  // (KneelDown → Repair → KneelUp) and it carries the Paladin's whole clip set besides; the Dwarven Sword rides at its hip (Prop_SwordHip) or in its right hand
  // (Prop_SwordHand). Made by tools/models/build-voidpirate.mjs.
  voidpirate: { path: C + 'voidpirate.glb', size: 2.05, rigged: true, anchor: 'mixamorigHips' },
  // The Merchant (Mixamo "Ch40": the bearded trader in a long coat): every merchant, the traders ashore (folk.ts) and the hands of merchant ships (crew.ts).
  // Idle / Walk / Run plus jump, turns and strafes from the Locomotion Pack; hair and beard are cut-out cards. Made by tools/models/build-merchant.mjs.
  merchant: { path: C + 'merchant.glb', size: 2.1, rigged: true, anchor: 'mixamorigHips' },
  // Creatures without a rig: they stand, sway and turn (world/creatures.ts).
  female_spirit: { path: K + 'female_spirit.glb', size: 2.4 },
  orc_warchief: { path: K + 'orc_warchief.glb', size: 2.8 },
  guardian_angel: { path: K + 'guardian_angel.glb', size: 3.6 },
  orc_brute: { path: K + 'orc_brute.glb', size: 2.7 },
  // Static people: the old man with a staff walks the villages (folk.ts), the raider is the Raider enemy's body (folk-enemy.ts).
  medieval_peasant: { path: K + 'medieval_peasant.glb', size: 2.0 },
  raider_human: { path: K + 'raider_human.glb', size: 2.15 },
  // Animals (shared fauna.ts species of the same names).
  wolf: { path: A + 'wolf.glb', size: 1.5, fit: 'length', rigged: true },
  // Houses (world/settlements.ts fits them to a building's footprint itself: size is only the viewer's).
  rusty_house_a: { path: B + 'rusty_house_a.glb', size: 9, fit: 'length' },
  rusty_house_b: { path: B + 'rusty_house_b.glb', size: 9, fit: 'length' },
  rusty_house_c: { path: B + 'rusty_house_c.glb', size: 9, fit: 'length' },
  prehistoric_house: { path: B + 'prehistoric_house.glb', size: 12, fit: 'length' },
  tree_house: { path: B + 'tree_house.glb', size: 20, foliage: true },
  // Landmark trees and props.
  banyan: { path: T + 'banyan.glb', size: 19, foliage: true },
  old_tree: { path: T + 'old_tree.glb', size: 13, foliage: true },
  pines: { path: T + 'pines.glb', size: 21, foliage: true },
  meat_rail: { path: '/models/world/props/meat_rail.glb', size: 2.3 },
} as const satisfies Record<string, WorldModelDef>;
export type WorldModelId = keyof typeof WORLD_MODELS;
export const WORLD_MODEL_IDS = Object.keys(WORLD_MODELS) as WorldModelId[];

/** Base clip names a model without them answers with another of its clips. */
const CLIP_ALIAS: Readonly<Record<string, string>> = { Attack: 'slash', WalkLook: 'Walk' };

/** Facing corrections measured in the model viewer (?models=1): the file's front → +Z. */
const YAW: Partial<Record<WorldModelId, number>> = {};
const BRIGHTER: ReadonlySet<string> = new Set(['crimson_pirate', 'dwarf_runesmith', 'goblin_scavenger', 'bounty_hunter', 'harbour_cutthroat', 'crimson_warlord', 'minotaur', 'mercenary_captain', 'sellsword', 'guardian_angel', 'medieval_peasant', 'raider_human', 'paladin']);
export function worldModelDef(id: WorldModelId): WorldModelDef { return { yaw: YAW[id] ?? 0, gain: BRIGHTER.has(id) ? 1.7 : 1, ...WORLD_MODELS[id] }; }

export type BaseClipName = 'Idle' | 'Walk' | 'Run' | 'Attack' | 'LookAround' | 'WalkLook';
/** The six base clips every rigged character has, or any clip name a model carries (the Paladin has twenty-six: see characters/paladin-motion.ts). */
export type ClipName = BaseClipName | (string & {});

/** What a clip file says about itself (animation extras written by tools/models/build-paladin.mjs); absent on models that carry none. */
export interface ClipInfo {
  /** Natural length (s) at speed 1. */
  duration: number;
  loop: boolean;
  /** Ground speed (m/s, at the model's registry size) a locomotion clip was authored for; 0 for clips that stay in place. */
  speed: number;
  /** For an attack: seconds into the clip (at speed 1) where the blow lands. */
  impact?: number;
}
/** How a clip is played: `once` plays it through and holds the last pose; `speed` scales time (1 = as authored); `freezeAt` stops it that many seconds in (a corpse stops reeling); `restart` replays a clip that is already playing. */
export interface PlayOptions { once?: boolean; speed?: number; fade?: number; freezeAt?: number; restart?: boolean }

/** A clone of a world model, ready to add to the scene. */
export interface WorldModelInstance {
  id: WorldModelId;
  /** Feet at the origin, facing +Z, at the registry size. Move / turn / scale this freely. */
  root: THREE.Group;
  /** Size of the prepared model (metres): x across, y up, z along. */
  size: THREE.Vector3;
  /** Names of the clips it has (empty for a static model). */
  clips: readonly string[];
  /** Cross-fade to a clip (no-op for static models or unknown names). */
  play(name: ClipName, fade?: number, opts?: PlayOptions): void;
  /** What the clip file says about a clip (length, loop, speed, blow time), or null for an unknown name. */
  clipInfo(name: ClipName): ClipInfo | null;
  /** True once a `once` clip has played through (or been frozen). */
  finished(): boolean;
  /** Advance the animation. */
  update(dt: number): void;
  /** Animation speed (1 = as authored). */
  setSpeed(k: number): void;
}

interface Template { id: WorldModelId; scene: THREE.Group; size: THREE.Vector3; clips: THREE.AnimationClip[]; rigged: boolean; info: Map<string, ClipInfo> }

let enabled = true;
/** Turn the world models off (viewers' models=0, to compare with the code-built world). */
export function setWorldModelsEnabled(on: boolean): void { enabled = on; }

/** True where models can load (a browser). Node tests and the server never fetch, so they always see the fallback. */
export function canLoadWorldModels(): boolean {
  return enabled && typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch !== 'undefined';
}

let loader: GLTFLoader | null = null;
function gltfLoader(): GLTFLoader {
  if (!loader) { loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder); }
  return loader;
}

const cache = new Map<WorldModelId, Promise<Template | null>>();
const ready = new Map<WorldModelId, Template | null>();

/** World-space bounds of the meshes under `root`, from their vertices (a skinned mesh in its bind pose). */
/** A carried prop (a weapon parented to a bone, named `Prop_*` by the build scripts): not part of the body's size, and keeps its own metal. */
const isProp = (o: THREE.Object3D): boolean => o.name.startsWith('Prop_') || !!o.parent?.name.startsWith('Prop_');

function measure(root: THREE.Object3D): THREE.Box3 {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3(), v = new THREE.Vector3();
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh) || isProp(o)) return;
    const pos = o.geometry.getAttribute('position');
    if (!pos) return;
    const skinned = o instanceof THREE.SkinnedMesh;
    // Every vertex: the lowest one is where the feet stand (done once per model).
    const step = 1;
    for (let i = 0; i < pos.count; i += step) {
      v.fromBufferAttribute(pos, i);
      if (skinned) o.applyBoneTransform(i, v);
      box.expandByPoint(v.applyMatrix4(o.matrixWorld));
    }
  });
  return box;
}

function prepare(id: WorldModelId, scene: THREE.Group, clips: THREE.AnimationClip[]): Template {
  const def = worldModelDef(id);
  scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    o.castShadow = true; o.receiveShadow = true;
    // A skinned mesh's bounds follow its bones; the file's static bounds would cull a walking figure at the screen edge.
    if (o instanceof THREE.SkinnedMesh) o.frustumCulled = false;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!(m instanceof THREE.MeshStandardMaterial)) continue;
      if (isProp(o)) { m.metalness = 0.8; m.roughness = 0.65; continue; }   // a steel blade under the sky's environment light (its texture modulates both)
      m.metalness = 0; m.roughness = Math.max(m.roughness, 0.85);
      if (def.gain && def.gain !== 1) m.color.multiplyScalar(def.gain);
      if (def.foliage && (m.alphaTest > 0 || m.transparent)) { m.side = THREE.DoubleSide; m.transparent = false; m.alphaTest = m.alphaTest || 0.4; m.depthWrite = true; }
    }
  });
  // Turn first, then measure: `size` and the centring are in the turned frame.
  const turn = new THREE.Group();
  turn.rotation.y = def.yaw ?? 0;
  turn.add(scene);
  const box = measure(turn);
  const dim = box.getSize(new THREE.Vector3());
  const along = def.fit === 'length' ? Math.max(dim.x, dim.z) : dim.y;
  const k = along > 1e-6 ? def.size / along : 1;
  const holder = new THREE.Group();
  holder.name = `world-model:${id}`;
  turn.scale.setScalar(k);
  let cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
  const anchor = def.anchor ? turn.getObjectByName(def.anchor) : null;
  if (anchor) { const p = anchor.getWorldPosition(new THREE.Vector3()); cx = p.x; cz = p.z; }   // `measure` has updated the world matrices
  turn.position.set(-cx * k, -box.min.y * k + (def.lift ?? 0), -cz * k);
  holder.add(turn);
  // What the clip files say about themselves (tools/models/build-paladin.mjs writes loop / speed / impact into each animation's extras). Speeds are in file units per second: k turns them into metres.
  const info = new Map<string, ClipInfo>();
  for (const c of clips) {
    const u = c.userData as { loop?: boolean; speed?: number; impact?: number };
    info.set(c.name, { duration: c.duration, loop: u.loop ?? true, speed: (u.speed ?? 0) * k, ...(typeof u.impact === 'number' ? { impact: u.impact } : {}) });
  }
  return { id, scene: holder, size: dim.multiplyScalar(k), clips, rigged: !!def.rigged && clips.length > 0, info };
}

/** Start (or reuse) the load of a model. Resolves to null where models cannot load or the file is missing / broken. */
export function loadWorldModel(id: WorldModelId): Promise<boolean> {
  let p = cache.get(id);
  if (!p) {
    if (!canLoadWorldModels()) p = Promise.resolve(null);
    else p = gltfLoader().loadAsync(WORLD_MODELS[id].path).then(
      gltf => prepare(id, gltf.scene, gltf.animations),
      (err: unknown) => { console.warn(`[models] ${WORLD_MODELS[id].path} failed to load; using the built-in shapes.`, err); return null; },
    );
    p = p.then(t => { ready.set(id, t); return t; });
    cache.set(id, p);
  }
  return p.then(t => !!t);
}

/** Load several models; resolves when all have settled. */
export function loadWorldModels(ids: readonly WorldModelId[]): Promise<void> {
  return Promise.all(ids.map(loadWorldModel)).then(() => undefined);
}

/** True once the model is loaded and usable; false if it failed or has not loaded yet. */
export function worldModelReady(id: WorldModelId): boolean { return !!ready.get(id); }

/** Size (metres) of a loaded model, or null. */
export function worldModelSize(id: WorldModelId): THREE.Vector3 | null { return ready.get(id)?.size ?? null; }

/**
 * A fresh instance if the model is loaded, else null (not loaded yet, failed, or models are off). Never fetches: call
 * loadWorldModel first and instantiate when it resolves.
 */
export function worldModelNow(id: WorldModelId): WorldModelInstance | null {
  const t = ready.get(id);
  if (!t || !enabled) return null;
  const root = (t.rigged ? cloneSkinned(t.scene) : t.scene.clone(true)) as THREE.Group;
  let mixer: THREE.AnimationMixer | null = null, current: THREE.AnimationAction | null = null, currentName: string | null = null;
  let currentOnce = false, freezeAt: number | null = null, frozen = false;
  const actions = new Map<string, THREE.AnimationAction>();
  if (t.rigged) {
    mixer = new THREE.AnimationMixer(root);
    for (const c of t.clips) actions.set(c.name, mixer.clipAction(c));
    // A model that carries a better-named clip answers to the base names too (the Paladin's `slash` is its `Attack`, its `Walk` its `WalkLook`).
    for (const [alias, real] of Object.entries(CLIP_ALIAS)) if (!actions.has(alias) && actions.has(real)) actions.set(alias, actions.get(real)!);
  }
  return {
    id, root, size: t.size.clone(), clips: [...actions.keys()],
    play(name, fade, opts) {
      const next = actions.get(name);
      if (!next) return;
      const once = !!opts?.once, speed = opts?.speed ?? 1;
      if (next === current && !opts?.restart && once === currentOnce) { next.timeScale = speed; return; }
      const prev = current;
      next.reset().setEffectiveWeight(1);
      next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
      next.clampWhenFinished = true;   // a one-shot holds its last pose until something else is played
      next.timeScale = speed;
      next.play();
      // Walk <-> run <-> walk-look share a foot cycle: start the new clip at the same phase so the feet do not hop; every pair gets its own fade length.
      if (prev && currentName && !once && !currentOnce && LOCOMOTION_CLIPS.has(currentName) && LOCOMOTION_CLIPS.has(name)) next.time = phaseMatchedTime(prev.time, prev.getClip().duration, next.getClip().duration);
      if (prev && prev !== next) prev.crossFadeTo(next, fade ?? fadeFor(currentName, name), false);
      current = next; currentName = name; currentOnce = once; freezeAt = opts?.freezeAt ?? null; frozen = false;
    },
    clipInfo(name) { return t.info.get(CLIP_ALIAS[name] && !t.info.has(name) ? CLIP_ALIAS[name] : name) ?? null; },
    finished() { return !!current && currentOnce && (frozen || current.time >= current.getClip().duration - 1e-3); },
    update(dt) {
      mixer?.update(dt);
      if (current && freezeAt !== null && !frozen && current.time >= freezeAt) { current.paused = true; frozen = true; }
    },
    setSpeed(k) { if (mixer) mixer.timeScale = k; },
  };
}

/**
 * All triangles of a loaded STATIC model as plain arrays in its prepared space (feet at the origin, registry size):
 * positions (9 per triangle) and linear RGB vertex colours. For callers that merge models into their own geometry.
 */
export function worldModelTriangles(id: WorldModelId): { pos: Float32Array; col: Float32Array; size: THREE.Vector3 } | null {
  const t = ready.get(id);
  if (!t || !enabled) return null;
  t.scene.updateMatrixWorld(true);
  const pos: number[] = [], col: number[] = [], v = new THREE.Vector3();
  t.scene.traverse(o => {
    if (!(o instanceof THREE.Mesh)) return;
    const P = o.geometry.getAttribute('position'), Cc = o.geometry.getAttribute('color'), I = o.geometry.getIndex();
    const mat = (Array.isArray(o.material) ? o.material[0] : o.material) as THREE.MeshStandardMaterial;
    const base = mat?.color ?? new THREE.Color(1, 1, 1);
    const n = I ? I.count : P.count;
    for (let i = 0; i < n; i++) {
      const k = I ? I.getX(i) : i;
      v.fromBufferAttribute(P, k).applyMatrix4(o.matrixWorld);
      pos.push(v.x, v.y, v.z);
      col.push((Cc ? Cc.getX(k) : 1) * base.r, (Cc ? Cc.getY(k) : 1) * base.g, (Cc ? Cc.getZ(k) : 1) * base.b);
    }
  });
  return { pos: new Float32Array(pos), col: new Float32Array(col), size: t.size.clone() };
}
