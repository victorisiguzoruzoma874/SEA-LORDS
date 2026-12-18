// The feel of the fight, in one place: it listens to what the server says happened (combat events, the player's health, the island bosses'
// messages) and answers with the camera (shake in the right pattern, punch-in, recoil), the hurt overlay (edge flash, where the blow came from,
// the low-health heartbeat), haptics, sound (combat-audio.ts) and a brief slow motion for the moments that earn it. Each enemy kind keeps its
// own voice and body feedback (creature-fx.ts); each boss its own sound (creature-fx-plan.ts bossVoice).
//
// Nothing here decides a hit or changes a number: every effect follows an event that already happened, and none of them is in the hit path.
import * as THREE from 'three';
import { ENEMIES, type CombatEvent, type HitEvent } from '@ahoy/shared';
import { AxeCaptain } from './characters/axe-captain';
import { slowMotion } from './combat-anim';
import type { CombatAudio } from './combat-audio';
import type { CombatClient } from './combat-client';
import { HURT_EDGE_AT, SHAKE_FREQ, damageAngle, hurtFeel, lowHealth, strikeFeel, type HurtSource, type WeaponLook } from './combat-feel';
import { cameraPunch, worldShake } from './camera-shake';
import { CreatureFx } from './creature-fx';
import { bossVoice, creatureFx, earshot } from './creature-fx-plan';
import { Haptics } from './haptics';
import { isHeavy } from './hit-fx-plan';
import { HurtOverlay } from './hurt-overlay';
import { impactKind } from './impact-plan';
import type { SlashFx } from './slash-fx';

const BOSS_ARCHETYPES = new Set(['ship_captain', 'wolf_boss', 'croc_brute', 'silverback']);
/** An island boss message (shared/src/islands-mod: IslandsRuntimeS2C 'isl_boss'). */
interface BossMsg { t: 'isl_boss'; boss: string; x: number; z: number; hp: number; maxHp: number; phase?: number; event?: { t: string; attack?: string; seconds?: number; radius?: number; knock?: number } }

export interface JuiceOpts {
  client: CombatClient;
  /** The slash trails: enemies' sword and axe blows get theirs too. */
  slash?: SlashFx;
  audio: CombatAudio;
  camera: THREE.Camera;
  /** The player's live health (ashore, swimming or in a boarding fight), or null when there is none to show: aboard your own ship, after a
   *  respawn. Read every frame; absent = only the combat_state updates (setHp). */
  vitals?: () => { hp: number; maxHp: number } | null;
  /** Where the overlay goes (over the canvas); absent = no overlay (tests, headless). */
  host?: HTMLElement | null;
  quality: 'low' | 'medium' | 'high';
}

export class CombatJuice {
  readonly creatures: CreatureFx;
  readonly overlay: HurtOverlay | null;
  readonly haptics = new Haptics();
  private maxHp = 0; private hp = -1;
  /** Seconds since the last combat_hit on the player (an hp drop without one is a boss's area blow). */
  private sinceHit = 99;
  private boss: { id: string; x: number; z: number; at: number; strikeAt: number; attack: string } | null = null;
  private clock = 0;
  /** A hit's edge flash waiting for the health it left (vitals may arrive a frame after the hit): shown only at half health or less. */
  private pendingEdge: { strength: number; hue: 'red' | 'ghost' | 'magic'; angle: number | null; at: number } | null = null;
  private space = -1;
  private dir = new THREE.Vector3();

  constructor(private o: JuiceOpts) {
    const c = o.client;
    this.creatures = new CreatureFx({
      audio: o.audio, quality: o.quality,
      dust: () => c.enemies.dustKit(),
      position: (id) => c.enemies.position(id),
      heading: (id) => { const v = c.enemies.views().find((x) => x.id === id); return v ? v.heading : null; },
      ground: (x, z) => c.enemies.groundAt(x, z),
      listener: () => c.playerPos(),
      shake: (amp, freq) => this.jolt(amp, freq),
    });
    this.overlay = o.host && typeof document !== 'undefined' ? new HurtOverlay(o.host.ownerDocument) : null;
    if (this.overlay && o.host) { this.overlay.el.style.zIndex = '3'; o.host.append(this.overlay.el); this.overlay.onBeat = (k) => o.audio.heartbeat(k); }
    c.onCombatEvent = (ev) => this.onEvent(ev);
  }

  /** Raise the fight's camera shake with a pattern (combat-feel.ts SHAKE_FREQ). */
  private jolt(amp: number, freq: number): void {
    const fx = this.o.client.fx;
    if (amp >= fx.shake * 0.8) fx.shakeFreq = freq;
    fx.shake = Math.max(fx.shake, Math.min(0.85, amp));
  }

  private look(): WeaponLook { return this.o.client.localFigure() instanceof AxeCaptain ? 'axe' : 'sword'; }
  private leaping(): boolean { const f = this.o.client.localFigure(); return f instanceof AxeCaptain && f.debug().clip === 'leap'; }
  private camYaw(): number { this.o.camera.getWorldDirection(this.dir); return Math.atan2(this.dir.x, this.dir.z); }

  onEvent(ev: CombatEvent): void {
    const c = this.o.client, me = c.me();
    if (ev.t === 'combat_telegraph') {
      const v = c.enemies.views().find((x) => x.id === ev.enemyId);
      if (v) {
        this.creatures.telegraph(ev.enemyId, v.archetype, ev.attackId, ev.windupSec);
        // a fighter's blade blow (not a bite or a grab): a cold steel trail along its real sword, or axe for the brutes and the captain
        const kind = ENEMIES[v.archetype]?.attacks.find((a) => a.id === ev.attackId)?.kind ?? 'melee';
        const plan = creatureFx(v.archetype, ev.attackId, kind as 'melee' | 'charge' | 'pounce'), fig = c.enemies.figure(ev.enemyId);
        if (fig && this.o.slash && (plan.strike === 'swish' || plan.strike === 'axe')) this.o.slash.startFoe(fig, ev.windupSec, plan.strike === 'axe' ? 'axe' : 'sword');
      }
      return;
    }
    if (ev.t !== 'combat_hit') return;
    if (ev.targetId === me) this.hurt(ev);
    else if (ev.attackerId === me) this.struck(ev);
  }

  /** The local player landed (or had blocked) a blow. */
  private struck(ev: HitEvent): void {
    const c = this.o.client, view = c.enemies.views().find((v) => v.id === ev.targetId);
    const big = !!view && (BOSS_ARCHETYPES.has(view.archetype) || isHeavy(view.archetype, ENEMIES[view.archetype]?.kit.scale ?? 1));
    const kind = impactKind(ev), f = strikeFeel(kind, this.look(), big, this.leaping());
    if (ev.blocked || ev.parried) this.o.audio.clang(!!ev.parried, 1);
    if (f.punch) cameraPunch.punch(f.punch);
    if (f.slowMo > 0) slowMotion(c.fx, f.slowMo);
    // the shake value itself comes from impact-plan (combat-anim addHitFeedback): here its pattern and the weapon's weight
    c.fx.shake = Math.min(0.85, c.fx.shake * f.shakeMul); c.fx.shakeFreq = SHAKE_FREQ[f.pattern];
    if (f.haptic) this.haptics.pulse(f.haptic, big ? 1 : 0.8);
  }

  /** What dealt a blow to the player. */
  private sourceOf(ev: HitEvent): HurtSource {
    const v = this.o.client.enemies.views().find((x) => x.id === ev.attackerId);
    if (!v) return 'blade';   // another player
    const a = ENEMIES[v.archetype]?.attacks.find((x) => x.id === ev.attackId);
    const src = creatureFx(v.archetype, ev.attackId ?? '', (a?.kind ?? 'melee') as 'melee' | 'charge' | 'pounce').hurt;
    return BOSS_ARCHETYPES.has(v.archetype) && src === 'blade' ? 'boss' : src;
  }

  /** The local player was hit (or blocked a blow). */
  private hurt(ev: HitEvent): void {
    this.sinceHit = 0;
    const c = this.o.client, au = this.o.audio, src = this.sourceOf(ev), guarded = ev.blocked || ev.parried;
    const f = hurtFeel(ev.damage, this.maxHp || 100, src, guarded);
    const me = c.playerPos(), from = c.enemies.position(ev.attackerId);
    if (guarded) { au.clang(!!ev.parried, 1); this.haptics.pulse('block'); this.jolt(f.shake, SHAKE_FREQ[f.pattern]); if (f.recoil) cameraPunch.punch(f.recoil * 0.5); return; }
    if (ev.damage <= 0) return;
    const ang = me && from ? damageAngle(from, me, this.camYaw()) : null;
    // with live health: already at half or less shows now (true before or after this hit lands); otherwise wait for the next reading
    const v = this.o.vitals?.();
    this.edge(f.flash, f.vignetteHue, ang, this.o.vitals ? (v && v.hp / v.maxHp <= HURT_EDGE_AT ? v.hp : -1) : this.hp >= 0 ? this.hp - ev.damage : -1);
    this.jolt(f.shake, SHAKE_FREQ[f.pattern]); cameraPunch.punch(f.recoil); this.haptics.pulse(f.haptic);
    const s = Math.min(1, ev.damage / Math.max(1, (this.maxHp || 100) * 0.25));
    au.bodyHit(s);
    if (src === 'grab') au.grab(false, 1); else if (src === 'ghost') au.grab(true, 1);
    if (me && from && (src === 'bite' || src === 'claw' || src === 'blade')) {
      // blood off the player, sprayed away from what struck them
      let dx = me.x - from.x, dz = me.z - from.z; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      c.enemies.bleed(me.x - dx * 0.15, c.enemies.groundAt(me.x, me.z) + 1.25, me.z - dz * 0.15, dx, dz, 'blood', src === 'bite' ? 9 : 6);
    }
  }

  /** The player's health from the server (combat_state). A drop no combat hit explains is a boss's area blow. */
  setHp(hp: number): void {
    if (this.o.vitals) return;   // the live health (update) is the truth; combat_state only comes after your own swings
    this.observe(hp, Math.max(this.maxHp, hp));
  }

  /** A hit's edge effects (flash + where it came from): only when health is at or below half. `after` = the health it left, if known (-1 = not yet). */
  private edge(strength: number, hue: 'red' | 'ghost' | 'magic', angle: number | null, after: number): void {
    if (!this.overlay) return;
    const v = this.o.vitals?.(), max = v?.maxHp ?? this.maxHp;
    if (after >= 0 && max > 0 && after / max <= HURT_EDGE_AT) { this.overlay.hurt(strength, hue, angle); this.pendingEdge = null; return; }
    this.pendingEdge = { strength, hue, angle, at: this.clock };   // decided when the new health is seen (update)
  }

  /** A health reading. Above half (healed, respawned): every edge effect off. A drop no combat hit explains is a boss's area blow. */
  private observe(hp: number, maxHp: number): void {
    if (!Number.isFinite(hp) || !Number.isFinite(maxHp) || maxHp <= 0) return;
    this.maxHp = maxHp;
    const prev = this.hp; this.hp = hp;
    const low = hp / maxHp <= HURT_EDGE_AT;
    if (this.pendingEdge && low && hp < prev) { const e = this.pendingEdge; this.overlay?.hurt(e.strength, e.hue, e.angle); }
    if (hp !== prev) this.pendingEdge = null;
    if (!low || hp <= 0) this.overlay?.clear();
    else this.overlay?.setLow(lowHealth(hp, maxHp));
    if (prev > 0 && hp < prev && this.sinceHit > 0.35) {
      const b = this.boss, recent = !!b && this.clock - b.strikeAt < 1.2;
      const voice = recent ? bossVoice(b!.id, b!.attack) : null, src: HurtSource = !recent ? 'blunt' : voice!.grab ? 'grab' : voice!.charge === 'earth' || voice!.charge === 'rage' ? 'boss' : 'magic';
      const f = hurtFeel(prev - hp, this.maxHp, src), me = this.o.client.playerPos();
      if (low) this.overlay?.hurt(f.flash, f.vignetteHue, recent && me ? damageAngle(b!, me, this.camYaw()) : null);
      this.jolt(f.shake, SHAKE_FREQ[f.pattern]); cameraPunch.punch(f.recoil); this.haptics.pulse(f.haptic);
      this.o.audio.bodyHit(Math.min(1, (prev - hp) / Math.max(1, this.maxHp * 0.25)));
      if (src === 'grab') this.o.audio.grab(false, 1);
    }
  }

  /** An island boss's message: its powers' sounds, the phase change and its fall. */
  onBossMessage(m: unknown): void {
    const r = m as BossMsg;
    if (!r || r.t !== 'isl_boss' || !r.event) return;
    const me = this.o.client.playerPos(), d = me ? Math.hypot(r.x - me.x, r.z - me.z) : 0, lvl = earshot(d, 2.2);
    const prev = this.boss;
    this.boss = { id: r.boss, x: r.x, z: r.z, at: this.clock, strikeAt: prev?.id === r.boss ? prev.strikeAt : -99, attack: prev?.id === r.boss ? prev.attack : '' };
    const ev = r.event, au = this.o.audio;
    if (ev.t === 'telegraph' && ev.attack && ev.attack !== 'intro') {
      const v = bossVoice(r.boss, ev.attack); this.boss.attack = ev.attack;
      au.charge(v.charge, ev.seconds ?? 1, lvl);
      if (v.roar > 0) au.roar(v.roar, lvl);
    } else if (ev.t === 'strike' && ev.attack) {
      const v = bossVoice(r.boss, ev.attack), size = Math.max(0.5, Math.min(2.2, (ev.radius ?? 4) / 4));
      this.boss.strikeAt = this.clock; this.boss.attack = ev.attack;
      au.blast(v.blast, size, lvl);
      if (v.strike === 'claw') au.claw(1.4, lvl); else if (v.strike === 'thud') au.thud(1.6, lvl); else if (v.strike === 'axe') au.swish(1, lvl, 'axe'); else if (v.strike === 'whoosh') au.whoosh(1.6, lvl);
      if (lvl > 0.2) this.haptics.pulse('boss', lvl * Math.min(1, size));
    } else if (ev.t === 'phase') {
      au.roar(1.8, Math.max(0.5, lvl)); au.blast(bossVoice(r.boss, '').blast, 1.6, Math.max(0.5, lvl));
      cameraPunch.punch(-1.2); this.jolt(0.5, SHAKE_FREQ.boss); this.haptics.pulse('boss');
    } else if (ev.t === 'defeated') {
      // the last blow: time slows, the view pushes in, the power bursts out of it one more time
      slowMotion(this.o.client.fx, 1.2); cameraPunch.punch(-2.6); this.jolt(0.7, SHAKE_FREQ.boss); this.haptics.pulse('boss');
      au.blast(bossVoice(r.boss, '').blast, 2.2, Math.max(0.6, lvl)); au.roar(2, Math.max(0.6, lvl));
    }
  }

  update(dt: number): void {
    this.clock += dt; this.sinceHit += dt;
    if (this.o.vitals) {
      const v = this.o.vitals();
      // no health to show (back aboard your own ship, respawned): everything off, and the next reading starts fresh
      if (!v) { if (this.hp !== -1) { this.hp = -1; this.pendingEdge = null; this.overlay?.clear(); } }
      else this.observe(v.hp, v.maxHp);
    }
    if (this.pendingEdge && this.clock - this.pendingEdge.at > 0.5) this.pendingEdge = null;   // the health never fell to half: no edge
    this.creatures.update(dt);
    this.overlay?.update(dt);
    // the fight's shake reaches the camera through the world shake bus, in its pattern
    const fx = this.o.client.fx;
    worldShake.set('combat', fx.shake, fx.shakeFreq);
    // a boss arena echoes (every island boss fights in a cave or a pit); the open world is nearly dry
    const space = this.boss && this.clock - this.boss.at < 6 ? 0.6 : 0.12;
    if (space !== this.space) { this.space = space; this.o.audio.setSpace(space); }
  }

  dispose(): void { this.overlay?.dispose(); worldShake.set('combat', 0); if (this.o.client.onCombatEvent) this.o.client.onCombatEvent = undefined; }
}
