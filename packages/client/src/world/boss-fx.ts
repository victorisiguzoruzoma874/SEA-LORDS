// The shared boss VFX kit: charge-up orbs, projectile bolts with glowing trails, and impact bursts, all with a hot gold-white core fading into the boss's own
// colour. Built from the same cheap parts the boss views already use (pooled additive Sprites with one shared soft texture, flat additive ring meshes, a
// dark scorch disc): no lights, no allocation per effect, nothing running once everything has faded. The caller owns `group` (add it to the boss view's
// group, so all positions are in the same space as the event marks) and calls update(dt) every frame.
//   charge(slot, x, y, z, k, palette)   immediate mode: call every frame while the boss is gathering power (k 0..1 = progress); a slot not touched for a
//                                       frame fades out by itself. Motes spiral into a swelling core and a glint star throbs at the end.
//   bolt(from, to, opts)                a projectile flies a parabola, its trail a chain of fading sprites; opts.onLand fires on arrival (the view adds its
//                                       own decal / puddle / shake there) and the kit adds the flash, rings, sparks, glints and scorch.
//   impact(x, y, z, palette, power)     the same burst without a bolt (a ground slam, a crystal bursting).
import * as THREE from 'three';
import type { Quality } from '../state/store';
import { arcPoint } from './boss-motion';
import { softTexture } from './hushwater-fx';
import { FX_TIERS, chargeSwell, hash01, heatColor, impactPlan, moteAt, trailFall, type FxPalette, type FxTier, type V3 } from './boss-fx-plan';

let glintTex: THREE.DataTexture | null = null;
/** A soft four-point star (shared): the glint that sells "hot" on a bolt's head and an impact. */
export function glintTexture(): THREE.DataTexture {
  if (glintTex) return glintTex;
  const n = 64, d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = (x - 31.5) / 32, v = (y - 31.5) / 32, r = Math.hypot(u, v);
    const a = Math.max(Math.exp(-(Math.abs(u) * 2.4 + Math.abs(v) * 30)), Math.exp(-(Math.abs(v) * 2.4 + Math.abs(u) * 30))) * Math.max(0, 1 - r * r) + Math.exp(-r * 7) * 0.9;
    d.set([255, 255, 255, Math.round(Math.min(1, a) * 255)], (y * n + x) * 4);
  }
  glintTex = new THREE.DataTexture(d, n, n, THREE.RGBAFormat); glintTex.needsUpdate = true; return glintTex;
}

interface Spr { s: THREE.Sprite; mat: THREE.SpriteMaterial }
const mkSprite = (parent: THREE.Group, map: THREE.Texture, blending: THREE.Blending = THREE.AdditiveBlending): Spr => {
  const mat = new THREE.SpriteMaterial({ map, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0, blending, fog: false, toneMapped: false });
  const s = new THREE.Sprite(mat); s.visible = false; s.frustumCulled = false; s.renderOrder = 8; parent.add(s);
  return { s, mat };
};
const show = (p: Spr, x: number, y: number, z: number, size: number, alpha: number, hex: number): void => {
  p.s.visible = alpha > 0.004 && size > 0.001; if (!p.s.visible) return;
  p.s.position.set(x, y, z); p.s.scale.setScalar(size); p.mat.opacity = Math.min(1, alpha); p.mat.color.setHex(hex);
};

interface Slot { core: Spr; halo: Spr; star: Spr; motes: Spr[]; touched: boolean; amp: number; t: number }
interface Bolt { on: boolean; age: number; delay: number; dur: number; from: V3; to: V3; arc: number; pal: FxPalette; size: number; power: number; impact: boolean; spin: number; core: Spr; halo: Spr; star: Spr; trail: Spr[]; onLand?: (x: number, y: number, z: number) => void }
interface Flash { on: boolean; age: number; dur: number; size: number; pal: FxPalette; s: Spr }
interface Ring { on: boolean; age: number; dur: number; r1: number; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; pal: FxPalette }
interface Spark { on: boolean; age: number; life: number; vx: number; vy: number; vz: number; size: number; heat0: number; pal: FxPalette; s: Spr; glint: boolean; spin: number }
interface Scorch { on: boolean; age: number; dur: number; r: number; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }

export interface BoltOpts {
  /** Flight time (s). */ dur: number;
  /** Seconds to wait before it leaves (a volley staggers its bolts). */ delay?: number;
  /** Parabola apex above the straight line (m); 0 = a flat shot. */ arc?: number;
  palette: FxPalette;
  /** Head diameter (m). */ size?: number;
  /** 0.5 small .. 2 huge: scales the impact. */ power?: number;
  /** Skip the kit's own impact (the view draws its own). */ noImpact?: boolean;
  /** Fires the frame the bolt lands. */ onLand?: (x: number, y: number, z: number) => void;
}

export class BossFx {
  readonly group = new THREE.Group();
  private tier: FxTier;
  private slots: Slot[] = []; private bolts: Bolt[] = []; private flashes: Flash[] = []; private rings: Ring[] = []; private sparks: Spark[] = []; private scorches: Scorch[] = [];
  private fc = 0; private rc = 0; private sc = 0; private kc = 0; private clock = 0; private disposed = false;
  private geos: THREE.BufferGeometry[] = [];

  constructor(quality: Quality, slots = 2) {
    this.group.name = 'boss-fx';
    const t = this.tier = FX_TIERS[quality], soft = softTexture(), star = glintTexture();
    for (let i = 0; i < slots; i++) this.slots.push({ core: mkSprite(this.group, soft), halo: mkSprite(this.group, soft), star: mkSprite(this.group, star), motes: Array.from({ length: t.motes }, () => mkSprite(this.group, soft)), touched: false, amp: 0, t: 0 });
    for (let i = 0; i < t.bolts; i++) this.bolts.push({ on: false, age: 0, delay: 0, dur: 1, from: [0, 0, 0], to: [0, 0, 0], arc: 0, pal: { core: 0xffffff, mid: 0xffffff, edge: 0xffffff }, size: 0.5, power: 1, impact: true, spin: 0, core: mkSprite(this.group, soft), halo: mkSprite(this.group, soft), star: mkSprite(this.group, star), trail: Array.from({ length: t.trail }, () => mkSprite(this.group, soft)) });
    for (let i = 0; i < t.flashes; i++) this.flashes.push({ on: false, age: 0, dur: 0.3, size: 3, pal: { core: 0xffffff, mid: 0xffffff, edge: 0xffffff }, s: mkSprite(this.group, soft) });
    const ringG = new THREE.RingGeometry(0.82, 1, 48); this.geos.push(ringG);
    for (let i = 0; i < t.rings; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
      const mesh = new THREE.Mesh(ringG, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 7; this.group.add(mesh);
      this.rings.push({ on: false, age: 0, dur: 0.6, r1: 3, mesh, mat, pal: { core: 0xffffff, mid: 0xffffff, edge: 0xffffff } });
    }
    const discG = new THREE.CircleGeometry(1, 28); this.geos.push(discG);
    for (let i = 0; i < t.scorch; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x050403, transparent: true, depthWrite: false, opacity: 0, fog: false });
      const mesh = new THREE.Mesh(discG, mat); mesh.rotation.x = -Math.PI / 2; mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 3; this.group.add(mesh);
      this.scorches.push({ on: false, age: 0, dur: 2.4, r: 1, mesh, mat });
    }
    const soft2 = soft;
    for (let i = 0; i < t.sparks; i++) this.sparks.push({ on: false, age: 0, life: 1, vx: 0, vy: 0, vz: 0, size: 0.1, heat0: 1, pal: { core: 0xffffff, mid: 0xffffff, edge: 0xffffff }, s: mkSprite(this.group, i % 5 === 0 && t.glints > 0 ? star : soft2), glint: i % 5 === 0 && t.glints > 0, spin: 0 });
  }

  /** Immediate-mode charge-up: call each frame while the boss gathers power at (x, y, z). `radius` is the swirl's reach (m); k runs 0..1 over the telegraph. */
  charge(slot: number, x: number, y: number, z: number, k: number, pal: FxPalette, radius = 1.8): void {
    const s = this.slots[slot]; if (!s || this.disposed) return;
    s.touched = true; s.amp = Math.min(1, s.amp + 0.25); s.t += 1 / 60;
    const t = this.clock, sw = chargeSwell(k, t) * s.amp, hot = Math.min(1, 0.4 + 0.6 * k);
    show(s.halo, x, y, z, (0.9 + 1.7 * sw) * radius * 0.6, 0.35 * s.amp * (0.4 + 0.6 * k), heatColor(pal, 0.45));
    show(s.core, x, y, z, (0.2 + 0.55 * sw) * radius * 0.5, 0.95 * s.amp, heatColor(pal, hot));
    show(s.star, x, y, z, (0.5 + 1.9 * sw * k) * radius * 0.6, (0.15 + 0.85 * k * k) * s.amp, pal.core);
    s.star.s.material.rotation = t * 1.5;
    const n = s.motes.length;
    for (let i = 0; i < n; i++) { const m = moteAt(i, n, t, k, radius * 1.5, slot * 17 + 3); show(s.motes[i], x + m.x, y + m.y, z + m.z, 0.09 + 0.12 * m.s, m.a * s.amp, heatColor(pal, 0.55 + 0.45 * m.s)); }
  }

  /** Launch a projectile. `from` / `to` are in the group's space. */
  bolt(from: V3, to: V3, o: BoltOpts): void {
    if (this.disposed) return;
    let b = this.bolts.find(q => !q.on);
    if (!b) b = this.bolts.reduce((a, c) => (a.age / a.dur > c.age / c.dur ? a : c));   // all busy: recycle the furthest along
    b.on = true; b.age = -(o.delay ?? 0); b.dur = Math.max(0.12, o.dur); b.from = from; b.to = to; b.arc = o.arc ?? 2; b.pal = o.palette; b.size = o.size ?? 0.5; b.power = o.power ?? 1; b.impact = !o.noImpact; b.onLand = o.onLand; b.spin = hash01(from[0] * 3.1 + to[2]) * 6;
  }

  /** The burst at a point: a gold-white flash, shock ring(s), a spray of sparks and glints, and a dark scorch on the floor. */
  impact(x: number, y: number, z: number, pal: FxPalette, power = 1, scorch = true): void {
    if (this.disposed) return;
    const p = impactPlan(power, this.tier);
    const f = this.flashes[this.fc++ % this.flashes.length]; if (f) { f.on = true; f.age = 0; f.dur = 0.34; f.size = p.flashSize; f.pal = pal; f.s.s.position.set(x, y + 0.3, z); }
    for (let i = 0; i < p.rings; i++) {
      const r = this.rings[this.rc++ % this.rings.length]; if (!r) break;
      r.on = true; r.age = -i * 0.09; r.dur = 0.55 + 0.15 * i; r.r1 = p.ringR * (1 + 0.6 * i); r.pal = pal; r.mesh.position.set(x, y + 0.08 + 0.02 * i, z);
    }
    for (let i = 0; i < p.sparks; i++) {
      const sp = this.sparks[this.kc++ % this.sparks.length]; if (!sp) break;
      const a = hash01(i * 7.3 + x * 1.9 + z * 0.7) * Math.PI * 2, k = 0.35 + 0.65 * hash01(i * 3.1 + z * 2.3), up = 0.5 + 0.9 * hash01(i * 5.7 + x);
      sp.on = true; sp.age = 0; sp.life = 0.45 + 0.6 * hash01(i + x * 4.4); sp.vx = Math.cos(a) * 5.5 * k * (0.6 + 0.4 * power); sp.vz = Math.sin(a) * 5.5 * k * (0.6 + 0.4 * power); sp.vy = 4.2 * up * (0.6 + 0.5 * power);
      sp.size = (sp.glint ? 0.55 : 0.16) * (0.6 + 0.6 * k); sp.heat0 = 0.7 + 0.3 * hash01(i * 1.3); sp.pal = pal; sp.spin = a;
      sp.s.s.position.set(x, y + 0.2, z); sp.s.s.visible = true;
    }
    if (scorch) { const c = this.scorches[this.sc++ % this.scorches.length]; if (c) { c.on = true; c.age = 0; c.dur = 2.6; c.r = p.scorchR; c.mesh.position.set(x, y + 0.035, z); c.mesh.scale.setScalar(p.scorchR * 0.5); c.mesh.visible = true; } }
  }

  /** Live effect counts (tests / budget). */
  live(): { bolts: number; sparks: number; flashes: number; rings: number; scorches: number; charging: number } {
    return { bolts: this.bolts.filter(b => b.on).length, sparks: this.sparks.filter(s => s.on).length, flashes: this.flashes.filter(f => f.on).length, rings: this.rings.filter(r => r.on).length, scorches: this.scorches.filter(c => c.on).length, charging: this.slots.filter(s => s.amp > 0.01).length };
  }

  update(dt: number): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt)); this.clock += dt;
    for (const s of this.slots) {
      if (!s.touched) {   // not fed this frame: fade out and hide
        s.amp = Math.max(0, s.amp - dt * 9);
        if (s.amp <= 0.004) { s.core.s.visible = s.halo.s.visible = s.star.s.visible = false; for (const m of s.motes) m.s.visible = false; }
        else { s.core.mat.opacity *= s.amp; s.halo.mat.opacity *= s.amp; s.star.mat.opacity *= s.amp; for (const m of s.motes) m.mat.opacity *= s.amp; }
      }
      s.touched = false;
    }
    for (const b of this.bolts) if (b.on) this.stepBolt(b, dt);
    for (const f of this.flashes) {
      if (!f.on) continue; f.age += dt;
      if (f.age >= f.dur) { f.on = false; f.s.s.visible = false; continue; }
      const u = f.age / f.dur, grow = 1 - Math.pow(1 - Math.min(1, u * 3), 3);
      show(f.s, f.s.s.position.x, f.s.s.position.y, f.s.s.position.z, f.size * (0.35 + 0.65 * grow), Math.pow(1 - u, 1.8), heatColor(f.pal, 1 - u * 0.5));
    }
    for (const r of this.rings) {
      if (!r.on) continue; r.age += dt;
      if (r.age < 0) { r.mesh.visible = false; continue; }
      if (r.age >= r.dur) { r.on = false; r.mesh.visible = false; continue; }
      const u = r.age / r.dur;
      r.mesh.visible = true; r.mesh.scale.setScalar(0.3 + (r.r1 - 0.3) * (1 - Math.pow(1 - u, 2.6))); r.mat.opacity = 0.85 * Math.pow(1 - u, 1.7); r.mat.color.setHex(heatColor(r.pal, 0.9 - 0.5 * u));
    }
    for (const sp of this.sparks) {
      if (!sp.on) continue; sp.age += dt;
      if (sp.age >= sp.life) { sp.on = false; sp.s.s.visible = false; continue; }
      const u = sp.age / sp.life, d = Math.exp(-1.8 * dt);
      sp.vx *= d; sp.vz *= d; sp.vy = sp.vy * d - 11 * dt;
      const p = sp.s.s.position; p.x += sp.vx * dt; p.y += sp.vy * dt; p.z += sp.vz * dt;
      show(sp.s, p.x, p.y, p.z, sp.size * (1 - 0.6 * u), Math.pow(1 - u, 1.2), heatColor(sp.pal, sp.heat0 * (1 - 0.7 * u)));
      if (sp.glint) sp.s.mat.rotation = sp.spin + u * 3;
    }
    for (const c of this.scorches) {
      if (!c.on) continue; c.age += dt;
      if (c.age >= c.dur) { c.on = false; c.mesh.visible = false; continue; }
      const u = c.age / c.dur;
      c.mesh.scale.setScalar(c.r * (0.5 + 0.5 * Math.min(1, u * 6))); c.mat.opacity = 0.5 * (1 - u) * Math.min(1, c.age / 0.08);
    }
  }

  private stepBolt(b: Bolt, dt: number): void {
    b.age += dt;
    if (b.age < 0) return;   // still waiting for its turn
    const u = Math.min(1, b.age / b.dur), hide = (): void => { b.core.s.visible = b.halo.s.visible = b.star.s.visible = false; for (const t of b.trail) t.s.visible = false; };
    if (b.age >= b.dur) {
      b.on = false; hide();
      const [x, y, z] = b.to;
      if (b.impact) this.impact(x, y, z, b.pal, b.power);
      b.onLand?.(x, y, z);
      return;
    }
    const at = (k: number): V3 => arcPoint(b.from, b.to, Math.max(0, k), b.arc);
    const [x, y, z] = at(u), pulse = 1 + 0.12 * Math.sin(this.clock * 40 + b.spin), s = b.size;
    show(b.halo, x, y, z, s * 3.2 * pulse, 0.5, heatColor(b.pal, 0.5));
    show(b.core, x, y, z, s * 1.3 * pulse, 1, heatColor(b.pal, 1));
    show(b.star, x, y, z, s * 3.6, 0.8 * Math.min(1, u * 5), b.pal.core); b.star.mat.rotation = this.clock * 6 + b.spin;
    const n = b.trail.length;
    for (let j = 0; j < n; j++) {
      const f = trailFall(j, n), [tx, ty, tz] = at(u - f.back / b.dur), fade = Math.min(1, u * 6);
      show(b.trail[j], tx + (hash01(j * 2.1 + b.spin) - 0.5) * 0.08 * s, ty, tz + (hash01(j * 3.7 + b.spin) - 0.5) * 0.08 * s, s * 1.5 * f.size, 0.75 * f.alpha * fade, heatColor(b.pal, 0.85 * f.alpha + 0.1));
    }
  }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    const sprites: Spr[] = [];
    for (const s of this.slots) sprites.push(s.core, s.halo, s.star, ...s.motes);
    for (const b of this.bolts) sprites.push(b.core, b.halo, b.star, ...b.trail);
    for (const f of this.flashes) sprites.push(f.s);
    for (const s of this.sparks) sprites.push(s.s);
    for (const p of sprites) p.mat.dispose();
    for (const r of this.rings) r.mat.dispose();
    for (const c of this.scorches) c.mat.dispose();
    for (const g of this.geos) g.dispose();
    this.group.removeFromParent();
  }
}
