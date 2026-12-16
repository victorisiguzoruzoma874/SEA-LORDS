// Captain Harrow Gale, the Wreck Captain: the boss of Sleeper's Isle's captain's deck (shared/islands-mod/boss.ts). Until now his fight was all server and HUD; this draws him.
// An island extra (island-extras.ts, island-local coordinates), driven only by `isl_boss` messages about BOSS_WRECK_CAPTAIN.id through the bus below (ONE hook line in
// world/index.ts: store.onMessage(feedCaptainMessage)). The server decides, this draws. He is the finished Axe Captain model (the Mixamo "Brute", axe in hand) at
// 1.7x, tinted drowned-green, standing at the deck's centre (he never walks):
//   * ENTRANCE (the 2 s `intro` telegraph): mist rolls over the deck, a ghost-light swirl gathers, he climbs out of the planks, the taunt clip peaks on a ROAR: a gold-white
//     flash, shock rings, a spray of sparks, a hard shake, and his eyes flare;
//   * telegraph: the clip's wind-up is stretched to `event.seconds` so the blow lands exactly at the strike (cutTime); a danger zone fills under the burst radius / each mark;
//   * cleave: a sweep of dust + sparks; slam: the anchor drives in: shock rings, chips, a column of sparks; tide_surge: arms wide, three rolling rings of spray;
//   * ghost_broadside (his ranged skill): the swirl gathers at his raised hand, then GHOST CANNONBALLS (gold-hot cores, sea-green trails) fall out of the mist over the water
//     and land on the marks exactly at the strike: flash, rings, sparks, scorch, dust and a shake each;
//   * phase change: a roar with rings; hit: a ~0.12 s white flash; defeat: the light drains, he sinks through the deck in a cloud of motes.
// No lights (the kit is sprites); pooled meshes only. Where models cannot load (tests, the server) everything but the body still plays.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { BOSS_ARENA_ZONE, BOSS_WRECK_CAPTAIN, groundY, zoneSite, type IslandDef } from '@ahoy/shared';
import type { Quality } from '../state/store';
import type { IslandExtra, IslandExtraCtx } from './island-extras';
import { AXE_CAPTAIN_HEIGHT_M, AXE_CAPTAIN_URL } from './characters/axe-captain-data';
import { canLoadWorldModels } from './model-library';
import { BossFx } from './boss-fx';
import { PALETTES, mixHex, palette } from './boss-fx-plan';
import { BossFollower, HitFlash, tookHit, turnTowardYaw } from './boss-motion';
import { DustFx } from './hushwater-fx';
import { shakeFalloff, worldShake } from './camera-shake';
import { ENTRANCE_SEC, ROAR_AT, broadsideOrigin, cutFor, cutTime, entranceAt, sinkAt, zoneFill, type CaptainCut } from './captain-plan';

export const CAPTAIN_SCALE = 1.7;
/** Drowned-fleet colours: sea-green light with a gold-white core. */
export const GHOST = palette(0x6ff2d2, 0x14506a, 0xfff0c0);
const TIDE = palette(0x58c8ff, 0x16407a, 0xfff4d0);
const WARN = 0x5fe8d0, HOT = 0xffd27a;
export const CAPTAIN_TIERS: Record<Quality, { dust: number; flat: number; zones: number }> = { low: { dust: 36, flat: 3, zones: 4 }, medium: { dust: 70, flat: 4, zones: 5 }, high: { dust: 110, flat: 6, zones: 6 } };

// ───────── the message bus ─────────
export interface CaptainMsg { t?: string; boss?: string; x?: number; z?: number; hp?: number; maxHp?: number; phase?: number; event?: Record<string, unknown> | null }
const listeners = new Set<(m: CaptainMsg) => void>();
/** Feed every server message here; only `isl_boss` about the Wreck Captain does anything. */
export function feedCaptainMessage(m: unknown): void {
  const r = m as CaptainMsg | null;
  if (!r || r.t !== 'isl_boss' || r.boss !== BOSS_WRECK_CAPTAIN.id) return;
  for (const l of listeners) l(r);
}
export function subscribeCaptainMessages(cb: (m: CaptainMsg) => void): () => void { listeners.add(cb); return () => { listeners.delete(cb); }; }

// ───────── the model (loaded once) ─────────
interface Asset { scene: THREE.Object3D; clips: Map<string, THREE.AnimationClip> }
let assetP: Promise<Asset | null> | null = null;
function loadAsset(): Promise<Asset | null> {
  if (!assetP) assetP = (async () => {
    if (!canLoadWorldModels()) return null;
    const g = await new GLTFLoader().loadAsync(AXE_CAPTAIN_URL);
    g.scene.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; o.userData.skipAutoShadow = true; } });
    return { scene: g.scene, clips: new Map(g.animations.map(a => [a.name, a])) };
  })().catch(err => { console.warn('[captain] the Axe Captain model failed to load; Harrow Gale will be drawn as light only.', err); return null; });
  return assetP;
}

interface Pt { x: number; z: number }
interface Zone { fill: THREE.Mesh; ring: THREE.Mesh; fm: THREE.MeshBasicMaterial; rm: THREE.MeshBasicMaterial; on: boolean; r: number; x: number; y: number; z: number; hold: number }
interface Shot { at: number; dur: number; mark: Pt; y: number; done: boolean }
interface Act { attack: string; cut: CaptainCut; seconds: number; t: number; struck: boolean; marks: Pt[]; rMark: number; radius: number; shots: Shot[]; yaw: number | undefined }

export class CaptainView {
  readonly group = new THREE.Group();
  private root = new THREE.Group();
  private fx: BossFx; private dust: DustFx;
  private zones: Zone[] = [];
  private mixer: THREE.AnimationMixer | null = null; private idle: THREE.AnimationAction | null = null; private shot: THREE.AnimationAction | null = null; private shotId = '';
  private clips = new Map<string, THREE.AnimationClip>();
  private mats: THREE.MeshStandardMaterial[] = []; private hand: THREE.Object3D | null = null;
  private follow = new BossFollower(); private flash = new HitFlash(0.12); private hpSeen = false; private prevHp = 0;
  private yaw = 0; private want: number | null = null;
  private clock = 0; private shown = false; private entrance = -1; private roared = false; private mist = 0;
  private act: Act | null = null; private sink = -1; private amp = 0; private camDist = 999; private eye = 0;
  private site: { x: number; z: number; y: number }; private unsub: (() => void) | null = null; private disposed = false;
  private owned: { dispose(): void }[] = [];
  private tmp = new THREE.Vector3(); private surge: { at: number; r: number }[] = [];
  /** Last drawn values (tests / debugging). */
  readonly look = { shown: false, lift: 0, action: 'none', zones: 0, quake: 0 };

  constructor(readonly def: IslandDef, readonly quality: Quality, subscribe: (cb: (m: CaptainMsg) => void) => () => void = subscribeCaptainMessages) {
    const z = zoneSite(BOSS_ARENA_ZONE)!, tier = CAPTAIN_TIERS[quality];
    this.site = { x: z.x, z: z.z, y: groundY(z.x, z.z) };
    this.group.name = 'captain'; this.group.position.set(z.x - def.x, this.site.y, z.z - def.z); this.group.visible = false;
    this.root.rotation.order = 'YXZ'; this.root.visible = false; this.group.add(this.root);
    this.fx = new BossFx(quality); this.group.add(this.fx.group);
    this.dust = new DustFx(tier.dust, tier.flat); this.group.add(this.dust.group);
    const rg = new THREE.RingGeometry(0.9, 1, 56), dg = new THREE.CircleGeometry(1, 48); this.owned.push(rg, dg);
    for (let i = 0; i < tier.zones; i++) {
      const mk = (g: THREE.BufferGeometry, order: number): { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } => {
        const mat = new THREE.MeshBasicMaterial({ color: WARN, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, toneMapped: false });
        const mesh = new THREE.Mesh(g, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.renderOrder = order; mesh.frustumCulled = false; mesh.userData.skipAutoShadow = true; this.group.add(mesh); this.owned.push(mat);
        return { mesh, mat };
      };
      const f = mk(dg, 9), r = mk(rg, 10);
      this.zones.push({ fill: f.mesh, ring: r.mesh, fm: f.mat, rm: r.mat, on: false, r: 1, x: 0, y: 0, z: 0, hold: 0 });
    }
    this.unsub = subscribe(m => this.onMessage(m));
    void loadAsset().then(a => { if (a && !this.disposed) this.mount(a); });
  }

  private mount(a: Asset): void {
    const scene = cloneSkinned(a.scene);
    scene.scale.setScalar(CAPTAIN_SCALE); this.clips = a.clips;
    scene.traverse(o => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      const mats = (Array.isArray(m.material) ? m.material : [m.material]).map(x => { const c = (x as THREE.MeshStandardMaterial).clone(); if (c.emissive) { c.emissive.setHex(0x0a3a34); c.emissiveIntensity = 0.5; this.mats.push(c); } return c; });
      m.material = Array.isArray(m.material) ? mats : mats[0];
    });
    this.hand = scene.getObjectByName('mixamorigRightHand') ?? null;
    this.mixer = new THREE.AnimationMixer(scene);
    const idle = this.clips.get('idle'); if (idle) { this.idle = this.mixer.clipAction(idle); this.idle.play(); }
    this.root.add(scene);
    this.root.visible = this.shown;
  }

  private face(deg: number | undefined): void { if (deg !== undefined && Number.isFinite(deg)) this.want = deg; }

  private onMessage(m: CaptainMsg): void {
    if (this.disposed) return;
    this.follow.feed({ x: m.x, z: m.z });
    const hp = m.hp ?? 0, max = m.maxHp ?? 1;
    if (this.hpSeen && tookHit(this.prevHp, hp, max)) this.flash.trigger();
    this.prevHp = hp; this.hpSeen = true;
    const ev = m.event as { t?: string; attack?: string; seconds?: number; radius?: number; rMark?: number; marks?: Pt[]; yaw?: number } | null | undefined;
    if (!ev) return;
    if (ev.t === 'defeated') { this.act = null; this.sink = 0; this.fx.impact(0, 1.5, 0, GHOST, 1.8, false); this.shake(0.7); return; }
    if (ev.t === 'phase') { this.begin('phase', 1.0, [], 0, 0, undefined); this.roarBurst(1.1); return; }
    if (ev.t === 'telegraph' && ev.attack === 'intro') {
      this.shown = true; this.sink = -1; this.entrance = 0; this.roared = false; this.mist = 0; this.act = null; this.root.visible = !!this.mixer; this.group.visible = true;
      this.begin('intro', ROAR_AT, [], 0, 0, undefined); return;
    }
    if (!this.shown) { this.shown = true; this.entrance = -1; this.group.visible = true; this.root.visible = !!this.mixer; this.sink = -1; }
    if (ev.t === 'telegraph' && ev.attack) { this.entrance = -1; this.begin(ev.attack, ev.seconds ?? 1.2, ev.marks ?? [], ev.rMark ?? ev.radius ?? 2.5, ev.radius ?? 3, ev.yaw); }
    else if (ev.t === 'strike' && this.act) this.strike(ev.marks ?? this.act.marks);
  }

  private begin(attack: string, seconds: number, marks: Pt[], rMark: number, radius: number, yaw: number | undefined): void {
    const cut = cutFor(attack);
    this.act = { attack, cut, seconds, t: 0, struck: false, marks, rMark, radius, yaw, shots: [] };
    this.face(yaw);
    this.zones.forEach(z => { z.on = false; z.fill.visible = z.ring.visible = false; });
    if (attack === 'intro' || attack === 'phase') return;
    if (marks.length) {
      marks.forEach((mk, i) => {
        const dur = 0.5 + 0.1 * i;
        this.zone(mk.x - this.site.x, groundY(mk.x, mk.z) - this.site.y, mk.z - this.site.z, rMark);
        this.act!.shots.push({ at: Math.max(0.1, seconds - dur), dur, mark: mk, y: groundY(mk.x, mk.z) - this.site.y, done: false });
      });
    } else this.zone(0, 0, 0, radius);
  }
  private zone(x: number, y: number, z: number, r: number): void {
    const q = this.zones.find(s => !s.on); if (!q) return;
    q.on = true; q.r = r; q.x = x; q.y = y; q.z = z; q.hold = 0; q.fill.visible = q.ring.visible = true; q.fill.position.set(x, y + 0.1, z); q.ring.position.set(x, y + 0.11, z); q.fill.scale.setScalar(r); q.ring.scale.setScalar(r);
  }

  private shake(a: number): void { this.amp = Math.max(this.amp, a); }
  private roarBurst(power: number): void {
    this.fx.impact(0, 1.2, 0, GHOST, power, false);
    this.dust.ring(0, 0, 0, 1.5, 9 * power, 0.7, 0x9ff6e4, 0.6, true); this.dust.puff(0, 0.2, 0, { count: 12, spread: 4, up: 1.4, size: 1.6, color: 0x9bb8b4, opacity: 0.4 }, this.clock);
    this.eye = 1; this.shake(0.55 * power);
  }

  private strike(marks: Pt[]): void {
    const a = this.act!; a.struck = true;
    const yaw = this.yaw, fx = Math.sin(yaw), fz = Math.cos(yaw);
    for (const s of a.shots) if (!s.done) { s.done = true; this.launch(s, 0.2); }
    this.zones.forEach(z => { if (z.on) z.hold = 0.001; });
    switch (a.attack) {
      case 'cleave': this.dust.arc(0, 0, 0, yaw, 1.2, a.radius + 1.5, 0.5, 0xbfe9e0, 0.7); this.fx.impact(fx * 2.2, 0.9, fz * 2.2, GHOST, 0.8, false); this.shake(0.35); break;
      case 'slam': this.fx.impact(fx * 3, 0.1, fz * 3, GHOST, 1.5); this.dust.ring(fx * 3, 0, fz * 3, 1, a.radius * 1.2, 0.6, 0xcdbfa4, 0.7); this.dust.chips(fx * 3, 0, fz * 3, 10, 5.5, this.clock); this.shake(0.6); break;
      case 'tide_surge': this.fx.impact(0, 0.1, 0, TIDE, 2, false); this.surge = [0, 0.18, 0.36].map(at => ({ at, r: a.radius * (0.85 + at * 0.4) })); this.shake(0.7); break;
      default: if (!marks.length) this.shake(0.3);
    }
  }
  private launch(s: Shot, dur: number): void {
    const o = broadsideOrigin({ x: this.site.x, z: this.site.z }, s.mark);
    const from: [number, number, number] = [o[0] - this.site.x, o[1], o[2] - this.site.z], to: [number, number, number] = [s.mark.x - this.site.x, s.y + 0.1, s.mark.z - this.site.z];
    this.fx.bolt(from, to, { dur, palette: GHOST, size: 0.8, power: 1.1, arc: 4, onLand: (x, y, z) => { this.dust.puff(x, y, z, { count: 7, spread: 2.4, up: 1.2, size: 1.1, color: 0x8fa9a4, opacity: 0.45 }, x + z); this.dust.chips(x, y, z, 5, 4.5, x * 3 + z); this.shake(0.28); } });
  }

  update(c: IslandExtraCtx): void {
    if (this.disposed) return;
    const dt = Math.min(0.1, Math.max(0, c.dt)); this.clock += dt;
    this.fx.update(dt); this.dust.update(dt);
    this.group.getWorldPosition(this.tmp); this.camDist = this.tmp.distanceTo(c.cam);
    this.amp *= Math.exp(-dt * 5.5); if (this.amp < 0.01) this.amp = 0;
    worldShake.set('captain', this.amp * shakeFalloff(this.camDist, 24, 200)); this.look.quake = this.amp;
    this.stepZones(dt);
    for (let i = this.surge.length - 1; i >= 0; i--) { const s = this.surge[i]; s.at -= dt; if (s.at <= 0) { this.dust.ring(0, 0, 0, 1.5, s.r, 0.7, 0x8fdcff, 0.7, true); this.dust.puff(0, 0.2, 0, { count: 8, spread: s.r * 0.55, up: 2, size: 1.3, color: 0xdff6ff, opacity: 0.5 }, this.clock + i); this.surge.splice(i, 1); } }
    if (!this.shown) return;
    this.yaw = this.want !== null ? turnTowardYaw(this.yaw, this.want, 6, dt) : this.yaw;
    this.root.rotation.y = this.yaw;
    let lift = 1, down = 0;
    if (this.entrance >= 0) {   // the entrance
      this.entrance += dt; const e = entranceAt(this.entrance); lift = e.lift;
      this.fx.charge(1, 0, 0.5 + 2.2 * e.lift, 0, e.gather, GHOST, 4.5);
      this.mist -= dt; if (this.mist <= 0 && e.gather > 0.05) { this.mist = 0.07; const a = this.clock * 7; this.dust.puff(Math.cos(a) * 3.2, 0, Math.sin(a) * 3.2, { count: 2, spread: 1.6, up: 0.9, size: 1.4, color: 0x8fb3ac, opacity: 0.32 }, this.clock); }
      if (!this.roared && this.entrance >= ROAR_AT) { this.roared = true; this.roarBurst(1.8); this.dust.chips(0, 0, 0, 12, 6, 3); }
      if (this.entrance >= ENTRANCE_SEC) this.entrance = -1;
    }
    if (this.sink >= 0) { this.sink += dt; down = sinkAt(this.sink); lift = 1 - down; if (down < 0.85 && this.clock % 0.06 < dt) this.dust.embers((Math.random() - 0.5) * 2, 1 + (1 - down) * 2, (Math.random() - 0.5) * 2, 2, this.clock, 0x6ff2d2); if (this.sink > 3.4) { this.shown = false; this.group.visible = false; this.sink = -1; } }
    this.root.position.y = -(1 - lift) * AXE_CAPTAIN_HEIGHT_M * CAPTAIN_SCALE * 1.05;
    this.stepAct(dt);
    // eyes / body glow: a drowned green that flares on the roar and flashes white on a hit
    this.eye = Math.max(0, this.eye - dt * 1.6);
    const hit = this.flash.update(dt), glow = 0.45 + 0.15 * Math.sin(this.clock * 2.1) + this.eye * 1.4 - down * 0.4;
    for (const m of this.mats) { m.emissiveIntensity = Math.max(0, glow + hit * 1.6); m.emissive.setHex(hit > 0.05 ? mixHex(0x0a3a34, 0xffffff, hit) : mixHex(0x0a3a34, 0xfff0c0, Math.min(1, this.eye))); }
    this.mixer?.update(dt);
    this.look.shown = this.shown; this.look.lift = lift; this.look.zones = this.zones.filter(z => z.on).length;
  }

  private stepAct(dt: number): void {
    const a = this.act;
    if (!a) { if (this.shot) this.shot.setEffectiveWeight(0); this.look.action = 'none'; return; }
    a.t += dt; this.look.action = a.attack;
    const ct = cutTime(a.cut, a.t, a.seconds);
    if (this.mixer) {
      if (this.shotId !== a.cut.clip) {
        this.shot?.stop(); const clip = this.clips.get(a.cut.clip); this.shotId = a.cut.clip;
        this.shot = clip ? this.mixer.clipAction(clip) : null; if (this.shot) { this.shot.setLoop(THREE.LoopOnce, 1); this.shot.clampWhenFinished = true; this.shot.play(); this.shot.paused = true; }
      }
      if (this.shot) { this.shot.time = ct.time; const w = Math.min(0.97, ct.weight); this.shot.setEffectiveWeight(w / Math.max(0.03, 1 - w)); }
    }
    if (!a.struck) {
      const k = a.t / a.seconds;
      if (a.attack === 'ghost_broadside' || a.attack === 'phase') { const h = this.hand; if (h) { h.getWorldPosition(this.tmp); this.group.worldToLocal(this.tmp); this.fx.charge(0, this.tmp.x, this.tmp.y + 0.6, this.tmp.z, k, GHOST, 2.4); } else this.fx.charge(0, 0, 4.4, 0, k, GHOST, 2.4); }
      else if (a.attack === 'tide_surge') this.fx.charge(0, 0, 0.6, 0, k, TIDE, a.radius * 0.5);
      else if (a.attack === 'slam' && k > 0.35) { const h = this.hand; if (h) { h.getWorldPosition(this.tmp); this.group.worldToLocal(this.tmp); this.fx.charge(0, this.tmp.x, this.tmp.y, this.tmp.z, k, PALETTES.powder, 1.6); } }
      for (const s of a.shots) if (!s.done && a.t >= s.at) { s.done = true; this.launch(s, s.dur); }
    } else if (ct.weight <= 0 && a.t > a.seconds + 0.4) { this.act = null; if (this.shot) this.shot.setEffectiveWeight(0); }
  }

  private stepZones(dt: number): void {
    for (const z of this.zones) {
      if (!z.on) continue;
      const a = this.act;
      if (z.hold > 0) {   // struck: one bright beat, then gone
        z.hold += dt; const u = Math.min(1, z.hold / 0.35);
        z.fm.opacity = 0.7 * (1 - u); z.rm.opacity = 0.95 * (1 - u); z.fm.color.setHex(HOT); z.rm.color.setHex(HOT);
        if (u >= 1) { z.on = false; z.fill.visible = z.ring.visible = false; }
        continue;
      }
      if (!a) { z.on = false; z.fill.visible = z.ring.visible = false; continue; }
      const f = zoneFill(a.t, a.seconds), pulse = 0.85 + 0.15 * Math.sin(this.clock * (10 + 14 * f)), col = mixHex(WARN, HOT, f * f);
      z.fm.color.setHex(col); z.rm.color.setHex(col);
      z.fm.opacity = Math.min(0.55, 0.06 + 0.5 * f) * pulse; z.rm.opacity = Math.min(1, 0.45 + 0.55 * f); z.fill.scale.setScalar(Math.max(0.05, z.r * (0.25 + 0.75 * Math.min(1, a.t / 0.25))));
    }
  }

  dispose(): void {
    if (this.disposed) return; this.disposed = true; this.unsub?.(); worldShake.set('captain', 0);
    this.fx.dispose(); this.dust.dispose(); this.mixer?.stopAllAction();
    for (const o of this.owned) o.dispose();
    for (const m of this.mats) m.dispose();
    this.group.removeFromParent();
  }
}

/** Mounted by island-extras.ts: null for every island but the one with the captain's deck (Sleeper's Isle). */
export function buildCaptainView(def: IslandDef, quality: Quality): IslandExtra | null {
  const z = zoneSite(BOSS_ARENA_ZONE);
  if (!z || def.id !== z.islandId) return null;
  const v = new CaptainView(def, quality);
  return { name: 'captain', group: v.group, update(c: IslandExtraCtx) { v.update(c); }, dispose() { v.dispose(); } };
}
