// Pooled melee IMPACT effects for the player's blows: a gold-white hit flash, a four-point glint, a directional spark fan, a shock ring (finishers, crits,
// kills, parries, guard breaks) and a ground dust kick for lunges / finishers. Same cheap parts as boss-fx.ts (additive Sprites, one shared soft texture,
// a few flat ring meshes): no lights, nothing allocated per hit, idle when nothing is alive. The owner adds `group` to the scene and calls update(dt).
import * as THREE from 'three';
import type { Quality } from '../state/store';
import { glintTexture } from './boss-fx';
import { hash01, mixHex } from './boss-fx-plan';
import { softTexture } from './hushwater-fx';
import { impactStyle, sparkFan, type ImpactKind, type ImpactSurface } from './impact-plan';

interface Spr { s: THREE.Sprite; mat: THREE.SpriteMaterial }
const mk = (g: THREE.Group, map: THREE.Texture, blending: THREE.Blending): Spr => {
  const mat = new THREE.SpriteMaterial({ map, color: 0xffffff, transparent: true, depthWrite: false, opacity: 0, blending, fog: false, toneMapped: false });
  const s = new THREE.Sprite(mat); s.visible = false; s.frustumCulled = false; s.renderOrder = 9; g.add(s); return { s, mat };
};
interface Flash { on: boolean; age: number; dur: number; size: number; core: number; edge: number; glint: boolean; spin: number; a: Spr; b: Spr }
interface Part { on: boolean; age: number; life: number; vx: number; vy: number; vz: number; size: number; core: number; edge: number; dust: boolean; s: Spr }
interface Ring { on: boolean; age: number; dur: number; r1: number; core: number; mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }

export class ImpactFx {
  readonly group = new THREE.Group();
  private flashes: Flash[] = []; private parts: Part[] = []; private rings: Ring[] = [];
  private fc = 0; private pc = 0; private rc = 0; private seed = 1; private disposed = false;
  private geo = new THREE.RingGeometry(0.8, 1, 36);

  constructor(private quality: Quality = 'high') {
    this.group.name = 'impact-fx';
    const low = quality === 'low', soft = softTexture(), star = glintTexture();
    for (let i = 0; i < (low ? 3 : 6); i++) this.flashes.push({ on: false, age: 0, dur: 0.22, size: 1, core: 0xffffff, edge: 0xffffff, glint: true, spin: 0, a: mk(this.group, soft, THREE.AdditiveBlending), b: mk(this.group, star, THREE.AdditiveBlending) });
    for (let i = 0; i < (low ? 28 : quality === 'medium' ? 56 : 96); i++) this.parts.push({ on: false, age: 0, life: 1, vx: 0, vy: 0, vz: 0, size: 0.1, core: 0xffffff, edge: 0xffffff, dust: false, s: mk(this.group, soft, THREE.AdditiveBlending) });
    for (let i = 0; i < (low ? 2 : 4); i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false, toneMapped: false });
      const mesh = new THREE.Mesh(this.geo, mat); mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 8; this.group.add(mesh);
      this.rings.push({ on: false, age: 0, dur: 0.4, r1: 2, core: 0xffffff, mesh, mat });
    }
  }

  /** A blow landed at (x, y, z), travelling along the unit direction (dx, dz). */
  hit(x: number, y: number, z: number, dx: number, dz: number, kind: ImpactKind, tier: number, heavy: boolean, surface: ImpactSurface = 'flesh', weight = 1): void {
    if (this.disposed) return;
    const st = impactStyle(kind, tier, heavy, this.quality, surface, weight), seed = (this.seed += 1.37) + x * 0.31 + z * 0.17;
    const f = this.flashes[this.fc++ % this.flashes.length];
    f.on = true; f.age = 0; f.dur = kind === 'block' ? 0.14 : 0.24; f.size = st.flash; f.core = st.core; f.edge = st.edge; f.glint = st.glint; f.spin = hash01(seed) * 3;
    f.a.s.position.set(x, y, z); f.b.s.position.set(x, y, z);
    const dl = Math.hypot(dx, dz) || 1;
    for (const p of sparkFan(st.sparks, dx / dl, dz / dl, st.spread, st.speed, seed)) {
      const q = this.parts[this.pc++ % this.parts.length];
      q.on = true; q.age = 0; q.life = p.life; q.vx = p.vx; q.vy = p.vy; q.vz = p.vz; q.size = p.size * (heavy ? 1.2 : 1); q.core = st.core; q.edge = st.edge; q.dust = false; q.s.s.position.set(x, y, z); q.s.mat.blending = THREE.AdditiveBlending;
    }
    // hide and stone shed grit; a ghost bleeds cold light, not sparks
    if (surface === 'stone' && kind !== 'block' && kind !== 'parry') this.dust(x, y - 0.3, z, dx, dz, heavy ? 5 : 3);
    if (st.ring) {
      const r = this.rings[this.rc++ % this.rings.length];
      r.on = true; r.age = 0; r.dur = 0.34 + 0.06 * Math.min(2, st.ringR); r.r1 = st.ringR; r.core = st.core; r.mesh.position.set(x, y, z);
      r.mesh.rotation.set(0, Math.atan2(dx, dz), 0);   // a ring standing on the blow's axis (faces the way it travelled) reads as a shock front
    }
  }

  /** A low brown dust kick at (x, y, z) fanning along (dx, dz): lunges and finishers biting the ground. */
  dust(x: number, y: number, z: number, dx: number, dz: number, n = 6): void {
    if (this.disposed || this.quality === 'low') return;
    const seed = (this.seed += 0.91) + x * 0.13, dl = Math.hypot(dx, dz) || 1;
    for (let i = 0; i < n; i++) {
      const a = (hash01(seed + i) - 0.5) * 1.8, c = Math.cos(a), s = Math.sin(a), sp = 1.2 + 1.6 * hash01(seed + i * 2.1);
      const q = this.parts[this.pc++ % this.parts.length], ux = dx / dl, uz = dz / dl;
      q.on = true; q.age = 0; q.life = 0.5 + 0.3 * hash01(seed + i * 4.2); q.vx = (ux * c - uz * s) * sp; q.vz = (ux * s + uz * c) * sp; q.vy = 0.5 + 0.6 * hash01(seed + i * 5.5);
      q.size = 0.28 + 0.2 * hash01(seed + i * 3.3); q.core = 0x9a8a72; q.edge = 0x6a5c48; q.dust = true; q.s.s.position.set(x, y + 0.1, z); q.s.mat.blending = THREE.NormalBlending;
    }
  }

  /** Live counts (tests / budget). */
  live(): { flashes: number; parts: number; rings: number } { return { flashes: this.flashes.filter(f => f.on).length, parts: this.parts.filter(p => p.on).length, rings: this.rings.filter(r => r.on).length }; }

  update(dt: number): void {
    if (this.disposed) return;
    dt = Math.min(0.1, Math.max(0, dt));
    for (const f of this.flashes) {
      if (!f.on) continue; f.age += dt;
      if (f.age >= f.dur) { f.on = false; f.a.s.visible = f.b.s.visible = false; continue; }
      const u = f.age / f.dur, grow = 1 - Math.pow(1 - Math.min(1, u * 4), 3), fade = Math.pow(1 - u, 1.6);
      f.a.s.visible = true; f.a.s.scale.setScalar(f.size * (0.4 + 0.8 * grow)); f.a.mat.opacity = 0.9 * fade; f.a.mat.color.setHex(mixHex(f.core, f.edge, u * 0.6));
      f.b.s.visible = f.glint; if (f.glint) { f.b.s.scale.setScalar(f.size * (0.8 + 1.6 * grow)); f.b.mat.opacity = fade; f.b.mat.color.setHex(f.core); f.b.mat.rotation = f.spin + u * 1.4; }
    }
    for (const p of this.parts) {
      if (!p.on) continue; p.age += dt;
      if (p.age >= p.life) { p.on = false; p.s.s.visible = false; continue; }
      const u = p.age / p.life, d = Math.exp((p.dust ? -2.6 : -1.6) * dt);
      p.vx *= d; p.vz *= d; p.vy = p.vy * d - (p.dust ? 1.5 : 10) * dt;
      const pos = p.s.s.position; pos.x += p.vx * dt; pos.y += p.vy * dt; pos.z += p.vz * dt;
      p.s.s.visible = true; p.s.s.scale.setScalar(p.dust ? p.size * (0.6 + 1.6 * u) : p.size * (1 - 0.5 * u));
      p.s.mat.opacity = p.dust ? 0.4 * (1 - u) : Math.pow(1 - u, 1.1); p.s.mat.color.setHex(mixHex(p.core, p.edge, p.dust ? u : Math.min(1, u * 1.4)));
    }
    for (const r of this.rings) {
      if (!r.on) continue; r.age += dt;
      if (r.age >= r.dur) { r.on = false; r.mesh.visible = false; continue; }
      const u = r.age / r.dur;
      r.mesh.visible = true; r.mesh.scale.setScalar(0.25 + (r.r1 - 0.25) * (1 - Math.pow(1 - u, 2.4))); r.mat.opacity = 0.8 * Math.pow(1 - u, 1.6); r.mat.color.setHex(mixHex(r.core, 0xffb040, u));
    }
  }

  dispose(): void {
    if (this.disposed) return; this.disposed = true;
    for (const f of this.flashes) { f.a.mat.dispose(); f.b.mat.dispose(); }
    for (const p of this.parts) p.s.mat.dispose();
    for (const r of this.rings) r.mat.dispose();
    this.geo.dispose(); this.group.removeFromParent();
  }
}
