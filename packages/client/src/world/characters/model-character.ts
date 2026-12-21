// Ship crews, captains, swimmers and boarding parties drawn from the rigged world models (world/model-library.ts).
//
// createCrewCharacter returns a Character like createCharacter does. Behind it sits the code-built figure (on screen until
// the model has loaded, and for good where models cannot load: tests, the server, a failed download) and, once loaded, the
// model that plays the part. The models have six clips (Idle, Walk, Run, Attack, LookAround, WalkLook) against the
// figure's thirty-odd poses, so poses are mapped: moving poses walk or run, fighting poses attack, station work stands
// and looks about, and the water / knocked-down poses tilt and sink the whole model.
// What a model does NOT carry over from the figure: the player's chosen look, faction outfit colours and held props
// (each model wears its own gear). Captains are cast per faction so allegiance still reads.
import * as THREE from 'three';
import { jointBlade, propBlade, type BladeAnchor } from './blade-anchor';
import type { CharacterRole, FactionId } from '@ahoy/shared';
import { createFolk, type FolkAct, type FolkFigure } from '../folk';
import { canLoadWorldModels, loadWorldModel, worldModelReady, type WorldModelId } from '../model-library';
import { isAttackPose, isRichModel, locomotionSpeed, loopClip, pickShot, planShot } from './paladin-motion';
import { Damped } from '../anim-blend';
import { AxeCaptain } from './axe-captain';
import { createCharacter, type Character, type CharacterOptions, type CombatProp, type Pose } from './index';

/** The model that plays a ship character who is not cast explicitly: every merchant is the Merchant (tools/models/build-merchant.mjs), anyone else the Paladin. Pure and stable. */
export function crewModel(role: CharacterRole, owner: FactionId | 'npc' | 'merchant', _look: number): WorldModelId {
  // every merchant, ashore or on a merchant ship's deck, is the Merchant
  if (role === 'merchant' || owner === 'merchant') return 'merchant';
  return 'paladin';
}

const PLUMB = new THREE.Quaternion();

/** How a model stands in for a pose: what it plays, and how the whole body is tilted / sunk (metres, radians). */
export interface PoseStandIn { act: FolkAct; pitch: number; y: number; z: number }
const UP: Omit<PoseStandIn, 'act'> = { pitch: 0, y: 0, z: 0 };

/** Pure. `h` is the model's standing height. */
export function poseStandIn(pose: Pose, h: number): PoseStandIn {
  switch (pose) {
    case 'walk': case 'board': return { act: 'walk', ...UP };
    case 'run': return { act: 'run', ...UP };
    case 'attack': case 'slash': case 'stab': case 'lunge': return { act: 'attack', ...UP };
    case 'repair': case 'bail': case 'haul': case 'work': case 'trade': case 'wave': case 'cheer': case 'hurt': case 'stagger': case 'fishing':
      return { act: 'look', ...UP };
    // Water: y = 0 is the surface. Treading keeps head and shoulders out; swimming lies forward along the surface.
    case 'tread': return { act: 'idle', pitch: 0.12, y: -h * 0.74, z: 0 };
    case 'swim': case 'swimFast': return { act: 'walk', pitch: 1.15, y: -0.62, z: -h * 0.45 };
    case 'climb': return { act: 'walk', pitch: -0.15, y: -h * 0.3, z: 0 };
    // Knocked out: on the back, floating at the surface (defeated) or lying on the deck (fall).
    case 'defeated': return { act: 'idle', pitch: -Math.PI / 2, y: -0.12, z: h * 0.5 };
    case 'fall': return { act: 'idle', pitch: -Math.PI / 2, y: 0.22, z: h * 0.5 };
    default: return { act: 'idle', ...UP };   // idle, helm, cannons, guard, parry
  }
}

/**
 * Poses only the code-built figure can play: its captured squat (repair), the hands on the wheel (helm) and the armed
 * fighting poses with a spear or sword in hand. The model has six clips and no props, so for these the figure is shown
 * and the model is hidden; every other pose stays with the model.
 */
export const FIGURE_POSES: ReadonlySet<Pose> = new Set<Pose>([
  'repair', 'helm', 'attack', 'slash', 'stab', 'lunge', 'guard', 'parry',
]);

class ModelCharacter implements Character {
  readonly root = new THREE.Group();
  readonly height: number;
  private fig: FolkFigure | null = null;
  private pose: Pose = 'idle';
  private clip: { pose: Pose; t: number; dur: number; hold: boolean } | null = null;
  private own = false;
  private fade = 1;
  private disposed = false;
  private shown: Pose | null = null;
  /** What the model's body does for the pose on show, and the critically damped tilt / sink that eases it there (a knock-down falls over instead of snapping flat). */
  private stand: PoseStandIn = { act: 'idle', ...UP };
  private ep = new Damped(0); private ey = new Damped(0); private ez = new Damped(0); private eased = false;
  /** The code-built figure (not the model) is on screen, for a pose only it can play. */
  private figureShown = false;
  private readonly holder = new THREE.Group();
  /** This figure's own copies of the shared model materials, made only while it is faded or highlighted. */
  private mine = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  private shared = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  /** A model with a clip for every move (the Paladin) is driven by clip name instead of through the five base acts, and never hides behind the code-built figure. */
  private readonly rich: boolean;
  /** Rich models: the one-shot clip request (Character.play) already handed to the model, the clip it chose, how many shots this fighter has thrown (picks the next cut), the loop on show,
   *  the chained swings of an attack STATE, and the ground speed the feet keep pace with. */
  private started: object | null = null;
  private shotClip: string | null = null;
  private shotNo: number;
  private loopName: string | null = 'Idle';
  private chainPose: Pose | null = null;
  private chainGap = 0;
  private groundSpeed = 0;
  private loopSpeed = 1;
  private tint: THREE.Color | null = null;
  private glow = 0;
  /** A model with its own repair clips (the Void Pirate: KneelDown → Repair → KneelUp): where it is in that sequence. */
  private kneel: 'down' | 'work' | 'up' | null = null;
  /** A model that carries its weapon as two props (the Void Pirate's sword): in the hand while fighting, at the hip otherwise. */
  private swordHand: THREE.Object3D | null = null;
  private swordHip: THREE.Object3D | null = null;
  /** A skinned sword on its own joint (the Paladin's), for the slash trail. */
  private swordJoint: { mesh: THREE.SkinnedMesh; joint: THREE.Bone } | null = null;
  /** A model with its own fishing clips and rod (the Void Pirate: FishCast, FishIdle, Prop_Rod with its line on a pivot at the tip): where it is in the routine, and
   *  how long until it reels in and casts again. */
  private fish: 'cast' | 'wait' | null = null;
  private recastIn = 0;
  private rod: THREE.Object3D | null = null;
  private rodLine: THREE.Object3D | null = null;

  constructor(private readonly inner: Character, private readonly modelId: WorldModelId, private readonly seed = 0.5, standIn = false) {
    this.height = inner.height;
    this.rich = isRichModel(modelId);
    this.shotNo = Math.floor(seed * 997);   // fighters start on different cuts
    // The code-built figure lives in a holder that stays hidden until the model is there (and for good for the rich models): a crew member is never seen as the stand-in.
    // A fighter (an enemy) is the exception: never invisible, so until its model arrives (or for good if the file fails to load) the code-built figure stands in, and a health bar never floats over nothing.
    this.holder.visible = standIn;
    this.holder.add(inner.root);
    this.root.add(this.holder);
    if (worldModelReady(modelId)) this.adopt();
    else void loadWorldModel(modelId).then(ok => { if (ok && !this.disposed) this.adopt(); else if (!ok && !this.disposed) this.holder.visible = true; });
  }

  /** The weapon edge for the slash trail: the pirate's sword while it is in her hand, the Paladin's sword on its joint. */
  bladeAnchor(): BladeAnchor | null {
    const h = this.swordHand as THREE.Mesh | null;
    if (h && h.visible && h.isMesh) { const a = propBlade(h, 0.3); return a ? { obj: h, ...a } : null; }
    const j = this.swordJoint;
    if (j && j.mesh.visible) { const a = jointBlade(j.mesh, j.joint); return a ? { obj: j.joint, ...a } : null; }
    return null;
  }

  /** The model has loaded: it takes over from the code-built figure. */
  private adopt(): void {
    const fig = createFolk(this.modelId, this.seed);
    if (!fig) return;
    fig.root.traverse(o => { o.userData.skipAutoShadow = true; if (o instanceof THREE.Mesh) this.shared.set(o, o.material); });
    this.holder.visible = this.figureShown;
    this.root.add(fig.root);
    this.fig = fig;
    if (this.rich) fig.setSpeed(1);   // a fight is timed to the server's clock: no 0.9..1.1 variance
    this.swordHand = fig.root.getObjectByName('Prop_SwordHand') ?? null;
    this.swordHip = fig.root.getObjectByName('Prop_SwordHip') ?? null;
    const joint = fig.root.getObjectByName('mixamorigSword_joint') as THREE.Bone | undefined;
    let blade: THREE.SkinnedMesh | null = null; fig.root.traverse((o) => { if (!blade && (o as THREE.SkinnedMesh).isSkinnedMesh && /sword/i.test(o.name)) blade = o as THREE.SkinnedMesh; });
    this.swordJoint = joint && blade ? { mesh: blade, joint } : null;
    this.rod = fig.root.getObjectByName('Prop_Rod') ?? null;
    this.rodLine = fig.root.getObjectByName('Prop_RodLine') ?? null;
    if (this.rod) this.rod.visible = false;
    this.shown = null; this.eased = false;
    this.restyle();
  }

  setPose(pose: Pose): void { this.pose = pose; this.inner.setPose(pose); }
  setHelmTurn(turn: number | undefined, wheel?: { x: number; y: number; z: number; r: number }): void { this.inner.setHelmTurn?.(turn, wheel); }
  setWeapon(weapon: CombatProp): void { this.inner.setWeapon(weapon); }
  setCarry(weapon: CombatProp | null): void { this.inner.setCarry(weapon); }
  setDrawn(drawn: boolean): void { this.inner.setDrawn(drawn); }
  isDrawn(): boolean { return this.inner.isDrawn(); }
  play(pose: Pose, durationSec: number, hold = false): void {
    this.inner.play(pose, durationSec, hold);
    this.clip = { pose, t: 0, dur: Math.max(0.05, durationSec), hold };
  }
  stopPlay(): void { this.inner.stopPlay(); this.clip = null; }
  playing(): Pose | null { return this.fig ? this.clip?.pose ?? null : this.inner.playing(); }

  update(dt: number, t: number): void {
    if (this.clip) { this.clip.t += dt; if (!this.clip.hold && this.clip.t >= this.clip.dur) this.clip = null; }
    const fig = this.fig;
    if (!fig) { this.inner.update(dt, t); return; }
    const pose = this.clip?.pose ?? this.pose;
    const figureShows = !this.rich && FIGURE_POSES.has(pose);
    if (figureShows !== this.figureShown) { this.figureShown = figureShows; this.restyle(); }
    if (figureShows) { this.inner.update(dt, t); return; }
    if (pose !== this.shown) { this.shown = pose; this.stand = poseStandIn(pose, fig.height); if (!this.rich) fig.setAct(this.stand.act); }
    if (this.rich) this.driveClips(fig, dt);
    if (this.swordHand) {
      // Drawn to fight (or swinging); sheathed for the chores, and always while kneeling at a repair.
      const armed = this.kneel === null && this.fish === null && (this.inner.isDrawn() || isAttackPose(pose));
      this.swordHand.visible = armed;
      if (this.swordHip) this.swordHip.visible = !armed;
    }
    // Tilt and sink ease to the pose (fast for a fall, a little slower otherwise); treading water bobs on top; everything else is the clip's own motion.
    const s = this.stand, bob = pose === 'tread' || pose === 'swim' || pose === 'swimFast' ? 0.05 * Math.sin(t * 2.4) : 0;
    if (!this.eased) { this.eased = true; this.ep.snap(s.pitch); this.ey.snap(s.y + bob); this.ez.snap(s.z); }
    const w = pose === 'fall' || pose === 'defeated' ? 15 : 9;
    fig.root.rotation.x = this.ep.update(s.pitch, w, dt);
    fig.root.position.set(0, this.ey.update(s.y + bob, w, dt), this.ez.update(s.z, w, dt));
    fig.update(dt, t);
    if (this.rod) {
      this.rod.visible = this.fish !== null;
      if (this.fish !== null && this.rodLine?.parent) {
        // The line hangs plumb from the tip, whatever the rod and the ship are doing.
        this.rodLine.parent.updateWorldMatrix(true, false);
        this.rodLine.quaternion.copy(this.rodLine.parent.getWorldQuaternion(PLUMB)).invert();
      }
    }
  }

  /** The speed (m/s) the body is moving over the ground: a walk or run keeps its feet in step with it. */
  setGroundSpeed(v: number): void { this.groundSpeed = Number.isFinite(v) ? Math.max(0, v) : 0; }

  /**
   * A tint over the whole model (multiplies its colours) and a faint glow of that colour (the enemy captain's red coat). null clears it.
   * Rich models only: the code-built figure and the other models keep their own look.
   */
  setTint(color: number | null, glow = 0): void {
    if (!this.rich) return;
    this.tint = color === null ? null : new THREE.Color(color);
    this.glow = glow;
    this.restyle();
  }

  /**
   * Rich models: pick the clip for this frame. A one-shot (Character.play) takes the next cut of its pose, timed so its blow lands when the caller said; an attack
   * STATE (setPose('slash')) swings cut after cut with a breath between; anything else loops (idle, walk, run, the chores) at a speed that keeps the feet on the ground.
   */
  private driveClips(fig: FolkFigure, dt: number): void {
    const c = this.clip;
    if (c && c !== this.started) {
      this.started = c;
      const clip = pickShot(c.pose, this.shotNo++);
      if (clip) {
        const plan = planShot(c.pose, clip, c.dur, fig.clipInfo(clip), c.hold);
        fig.playClip(clip, { once: true, speed: plan.speed, freezeAt: plan.freezeAt, fade: isAttackPose(c.pose) ? 0.08 : 0.1, restart: true });
        this.shotClip = clip; this.loopName = null; this.chainPose = null; this.kneel = null; this.fish = null;
      }
    }
    if (!c && this.started) { this.started = null; this.shotClip = null; this.loopName = null; }   // the shot is over: back to the pose
    if (this.shotClip && c) return;                                                                   // playing (a held one stays on its last pose)
    // An attack state: swing, breathe, swing again.
    if (isAttackPose(this.pose)) {
      this.kneel = null; this.fish = null;
      if (this.chainPose !== this.pose) { this.chainPose = this.pose; this.shotClip = null; this.chainGap = 0; }
      if (this.shotClip && !fig.clipFinished()) return;
      if (this.shotClip) { this.shotClip = null; this.chainGap = 0.25 + 0.5 * ((this.shotNo * 0.618) % 1); this.loopName = null; }
      if (this.chainGap > 0) { this.chainGap -= dt; this.playLoop(fig, 'Idle'); return; }
      const clip = pickShot(this.pose, this.shotNo++);
      if (clip) { fig.playClip(clip, { once: true, speed: 1, fade: 0.12, restart: true }); this.shotClip = clip; this.loopName = null; return; }
    } else this.chainPose = null;
    if (this.repairSequence(fig)) return;
    if (this.fishingSequence(fig, dt)) return;
    this.playLoop(fig, loopClip(this.pose));
  }

  /**
   * A model with its own fishing clips: casts (FishCast: swing back, throw, reel a little), then holds the rod (FishIdle, looped) and every 12-30 s reels in and casts
   * again, for as long as the pose is `fishing`. The rod shows only meanwhile. True while the routine owns the body.
   */
  private fishingSequence(fig: FolkFigure, dt: number): boolean {
    if (this.pose !== 'fishing' || !fig.clipInfo('FishIdle')) { this.fish = null; return false; }
    if (this.fish === null || (this.fish === 'wait' && (this.recastIn -= dt) <= 0)) {
      fig.playClip(fig.clipInfo('FishCast') ? 'FishCast' : 'FishIdle', { once: !!fig.clipInfo('FishCast'), fade: 0.3, restart: true });
      this.fish = 'cast'; this.loopName = null;
    } else if (this.fish === 'cast' && fig.clipFinished()) {
      fig.playClip('FishIdle', { fade: 0.4 });
      this.fish = 'wait'; this.loopName = 'FishIdle';
      this.recastIn = 12 + 18 * ((this.shotNo++ * 0.618) % 1);
    }
    return true;
  }

  /**
   * A model with its own repair clips: kneels (KneelDown), works at the hull (Repair, looped) for as long as the pose is `repair`, and gets back up (KneelUp) when it
   * is over, unless it walks straight off (then the walk takes over at once). True while the sequence owns the body.
   */
  private repairSequence(fig: FolkFigure): boolean {
    if (!fig.clipInfo('Repair')) return false;
    const standing = loopClip(this.pose) === 'Idle';
    if (this.pose === 'repair') {
      if (this.kneel === null || this.kneel === 'up') {
        fig.playClip('KneelDown', { once: true, fade: 0.25, restart: true });
        this.kneel = 'down'; this.loopName = null;
      } else if (this.kneel === 'down' && fig.clipFinished()) {
        fig.playClip('Repair', { fade: 0.35 });
        this.kneel = 'work'; this.loopName = 'Repair';
      }
      return true;
    }
    if (this.kneel === 'down' || this.kneel === 'work') {
      if (!standing) { this.kneel = null; return false; }
      fig.playClip('KneelUp', { once: true, fade: 0.3, restart: true });
      this.kneel = 'up'; this.loopName = null;
      return true;
    }
    if (this.kneel === 'up') {
      if (standing && !fig.clipFinished()) return true;
      this.kneel = null;
    }
    return false;
  }

  private playLoop(fig: FolkFigure, want: string): void {
    const moving = want === 'Walk' || want === 'Run';
    const speed = moving ? locomotionSpeed(this.groundSpeed, fig.clipInfo(want)?.speed ?? 0) : 1;
    if (this.loopName === want && Math.abs(speed - this.loopSpeed) < 0.03) return;
    fig.playClip(want, { speed, fade: this.loopName === want ? undefined : moving ? 0.2 : 0.3 });
    this.loopName = want; this.loopSpeed = speed;
  }

  setOwn(own: boolean): void { this.inner.setOwn(own); if (own !== this.own) { this.own = own; this.restyle(); } }
  setFade(alpha: number): void {
    this.inner.setFade(alpha);
    const a = Math.max(0, Math.min(1, alpha));
    if (a !== this.fade) { this.fade = a; this.restyle(); }
  }

  /** Gold rim for the local player's own figure, and opacity while fading. Models share materials: a styled figure gets its own. */
  private restyle(): void {
    if (!this.fig) return;
    this.holder.visible = this.figureShown && this.fade > 0.01;
    const styled = this.own || this.fade < 1 || !!this.tint;
    this.fig.root.visible = this.fade > 0.01 && !this.figureShown;
    for (const [mesh, orig] of this.shared) {
      if (!styled) { mesh.material = orig; continue; }
      const one = (m: THREE.Material): THREE.Material => {
        if (!(m instanceof THREE.MeshStandardMaterial)) return m;
        let c = this.mine.get(m);
        if (!c) { c = m.clone(); this.mine.set(m, c); }
        c.transparent = this.fade < 1; c.opacity = this.fade; c.depthWrite = this.fade > 0.5;
        c.color.copy(m.color); if (this.tint) c.color.multiply(this.tint);
        c.emissive.set(this.own ? '#20160a' : '#000000'); c.emissiveIntensity = 1;
        if (this.tint && this.glow > 0) { c.emissive.copy(this.tint).multiplyScalar(this.glow); }
        return c;
      };
      mesh.material = Array.isArray(orig) ? orig.map(one) : one(orig);
    }
  }

  dispose(): void {
    this.disposed = true;
    this.fig?.dispose(); this.fig = null;
    for (const m of this.mine.values()) m.dispose();
    this.mine.clear(); this.shared.clear();
    this.inner.dispose();
    this.root.removeFromParent();
  }
}

/**
 * A ship character (deck crew, captain, swimmer, boarder) or harbor hand: the code-built figure where models cannot load,
 * otherwise the same figure with its world model taking over as soon as that has loaded. `model` casts a specific model
 * (the harbor folk); without it the model follows crewModel.
 */
/** Start (or reuse) the load of the Paladin so a hostile never appears as the code-built stand-in. Safe anywhere: a no-op where models cannot load. */
export function preloadPaladin(): void { if (canLoadWorldModels()) void loadWorldModel('paladin'); }

/**
 * A hostile on a ship (an NPC ship's hands, the raiders and defenders of a boarding fight, the enemy captain): the Paladin, with all its clips. Where models cannot load
 * (tests, the server) or until the file has arrived it is the code-built figure, as for every other model. The enemy captain is built as a plain crew figure underneath:
 * the Axe Captain is a finished model of his own and has no place behind the Paladin.
 */
export function createPaladinCharacter(opts: CharacterOptions): Character {
  const inner = createCharacter(opts.role === 'captain' ? { ...opts, role: 'crew' } : opts);
  if (!canLoadWorldModels()) return inner;
  return new ModelCharacter(inner, 'paladin', (Math.imul(opts.look ^ (opts.look >>> 13), 2246822519) >>> 0) / 4294967296, opts.role !== 'crew' && opts.role !== 'captain');
}

/** Start (or reuse) the load of the Void Pirate, so your ship's sailors are never seen as the code-built stand-in for long. A no-op where models cannot load. */
export function preloadPirate(): void { if (canLoadWorldModels()) void loadWorldModel('voidpirate'); }

/**
 * An NPC sailor of the player's own ship: the Void Pirate, with its kneeling repair and the Dwarven Sword (at the hip; in hand once drawn to fight) and the
 * Paladin's whole clip set for everything else. Where models cannot load (tests, the server) or until the file has arrived it is the code-built figure.
 */
export function createPirateCharacter(opts: CharacterOptions): Character {
  const inner = createCharacter(opts);
  if (!canLoadWorldModels()) return inner;
  return new ModelCharacter(inner, 'voidpirate', (Math.imul(opts.look ^ (opts.look >>> 13), 2246822519) >>> 0) / 4294967296);
}

export function createCrewCharacter(opts: CharacterOptions, model?: WorldModelId): Character {
  const inner = createCharacter(opts);
  if (inner instanceof AxeCaptain || !canLoadWorldModels()) return inner;   // the Axe Captain is a finished model of his own
  return new ModelCharacter(inner, model ?? crewModel(opts.role, opts.owner, opts.look), (Math.imul(opts.look ^ (opts.look >>> 13), 2246822519) >>> 0) / 4294967296);
}

/**
 * A person on a ship who is not a hostile and not one of your NPC sailors: every human (you, a captain, anyone who joined a crew) is the Sea Lord, the Axe Captain,
 * exactly as you look on your own ship, and every merchant is the Merchant. There is no other crew build.
 */
export function createSailorCharacter(opts: CharacterOptions): Character {
  if (opts.role === 'merchant' || opts.owner === 'merchant') return createCrewCharacter(opts);
  return createCharacter({ ...opts, own: true, referenceId: 'tide-reaver-boarder', unarmedIdle: true, mocap: true });
}
