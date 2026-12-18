// Plays each enemy kind's combat voice and body feedback (creature-fx-plan.ts) on the server's telegraphs: the growl, roar, hiss or wail as the
// wind-up starts; the bite, claw rake, grab, whoosh or blade at the end of it; and, for the attacks that leave the ground (a wolf's or tiger's
// pounce, a chimp's leap, a gorilla's or boar's charge), a dust burst where it launches and a landing at the end of the active window: a dust
// ring, a thud and, for the heavy ones near the player, a camera jolt. Wraiths trail pale wisps instead of dust.
//
// Event-driven: a telegraph books its two moments in a fixed pool, stepped every frame; nothing is allocated per attack and an idle fight costs
// one loop over an empty pool. The effects are visual and audio only: hits, damage and timing stay the server's.
import { ENEMIES } from '@ahoy/shared';
import type { CombatAudio } from './combat-audio';
import { creatureFx, earshot, type CreatureFx as Plan } from './creature-fx-plan';
import type { DustFx } from './hushwater-fx';

interface Booked { on: boolean; id: string; plan: Plan; strikeIn: number; landIn: number; struck: boolean; x: number; z: number; heading: number }
export interface CreatureEnv {
  audio: CombatAudio;
  dust(): DustFx;
  /** Where an enemy is now (null once it is gone). */
  position(id: string): { x: number; y: number; z: number } | null;
  heading(id: string): number | null;
  ground(x: number, z: number): number;
  /** The listener (the local player), or null. */
  listener(): { x: number; z: number } | null;
  /** A local jolt (0..1) with its pattern (combat-feel.ts SHAKE_FREQ). */
  shake(amp: number, freq: number): void;
  quality: 'low' | 'medium' | 'high';
}

const POOL = 16;

export class CreatureFx {
  private pool: Booked[] = Array.from({ length: POOL }, () => ({ on: false, id: '', plan: creatureFx('', ''), strikeIn: 0, landIn: 0, struck: false, x: 0, z: 0, heading: 0 }));
  private cursor = 0;
  private seed = 1;
  constructor(private env: CreatureEnv) {}

  /** A telegraph from the server: enemy `id` of `archetype` starts attack `attackId`, its blow going out in `windupSec`. */
  telegraph(id: string, archetype: string, attackId: string, windupSec: number): void {
    const def = ENEMIES[archetype as keyof typeof ENEMIES], a = def?.attacks.find((x) => x.id === attackId);
    const plan = creatureFx(archetype, attackId, (a?.kind ?? 'melee') as 'melee' | 'charge' | 'pounce');
    const lvl = this.level(id, plan.size);
    if (lvl > 0) {
      const au = this.env.audio;
      if (plan.voice === 'growl') au.growl(plan.size, lvl); else if (plan.voice === 'roar') au.roar(plan.size, lvl);
      else if (plan.voice === 'wail') au.wail(lvl); else if (plan.voice === 'hiss') au.growl(plan.size * 0.5, lvl * 0.7);
    }
    let b = this.pool.find((x) => !x.on);
    if (!b) { b = this.pool[this.cursor]!; this.cursor = (this.cursor + 1) % POOL; }   // a crowd: reuse the oldest booking
    b.on = true; b.id = id; b.plan = plan; b.strikeIn = Math.max(0, windupSec); b.landIn = Math.max(0, windupSec) + Math.max(0.15, a?.activeSec ?? 0.25); b.struck = false;
    const p = this.env.position(id); b.x = p?.x ?? 0; b.z = p?.z ?? 0; b.heading = this.env.heading(id) ?? 0;
  }

  /** Bookings in flight (tests / budget). */
  live(): number { let n = 0; for (const b of this.pool) if (b.on) n++; return n; }

  update(dt: number): void {
    for (const b of this.pool) {
      if (!b.on) continue;
      b.strikeIn -= dt; b.landIn -= dt;
      if (!b.struck && b.strikeIn <= 0) { b.struck = true; this.strike(b); }
      if (b.landIn <= 0) { b.on = false; if (b.plan.airborne || b.plan.heavyLand) this.land(b); }
    }
  }

  private level(id: string, size: number): number {
    const me = this.env.listener(), p = this.env.position(id);
    if (!me || !p) return 0;
    return earshot(Math.hypot(p.x - me.x, p.z - me.z), size);
  }

  private strike(b: Booked): void {
    const p = this.env.position(b.id); if (p) { b.x = p.x; b.z = p.z; b.heading = this.env.heading(b.id) ?? b.heading; }
    const lvl = this.level(b.id, b.plan.size), au = this.env.audio, k = b.plan.size;
    if (lvl > 0) {
      switch (b.plan.strike) {
        case 'bite': au.bite(k, lvl); break;
        case 'claw': au.claw(k, lvl); break;
        case 'grab': au.whoosh(k * 0.8, lvl); break;   // the reach; the grip itself sounds when it lands on the player
        case 'axe': au.swish(0.8, lvl, 'axe'); break;
        case 'swish': au.swish(0.4, lvl, 'sword'); break;
        case 'whoosh': au.whoosh(k, lvl); break;
        case 'thud': au.whoosh(k * 0.8, lvl * 0.7); break;   // the arm coming down; the thud is the landing
        case 'ghost': au.grab(true, lvl * 0.8); break;
      }
    }
    if (this.env.quality === 'low' && !b.plan.airborne) return;
    const fx = Math.sin(b.heading), fz = Math.cos(b.heading), y = this.env.ground(b.x, b.z), dust = this.env.dust();
    if (b.plan.ghostly) {
      // the wraith reaches: cold wisps streaming forward from its body
      dust.puff(b.x + fx * 0.6, y + 1.1, b.z + fz * 0.6, { count: 6, spread: 0.5, up: 0.25, size: 0.55, grow: 1.6, life: 0.9, color: 0xbfeee8, opacity: 0.32 }, this.seed += 1.3);
      dust.embers(b.x + fx * 0.8, y + 1.2, b.z + fz * 0.8, 5, this.seed, 0x9fe6ff);
    } else if (b.plan.airborne) {
      // push-off: dirt kicked back from the hind feet
      dust.puff(b.x - fx * 0.4, y + 0.08, b.z - fz * 0.4, { count: 4 + Math.round(4 * k), spread: 0.5 + 0.5 * k, up: 0.35, size: 0.4 + 0.45 * k, grow: 1.5, life: 0.7, color: 0xb9a888, opacity: 0.42 }, this.seed += 1.7);
      dust.chips(b.x - fx * 0.3, y + 0.05, b.z - fz * 0.3, 3 + Math.round(3 * k), 2.5 + 1.5 * k, this.seed);
    }
  }

  private land(b: Booked): void {
    const p = this.env.position(b.id); if (p) { b.x = p.x; b.z = p.z; }
    const k = b.plan.size, y = this.env.ground(b.x, b.z), lvl = this.level(b.id, k), dust = this.env.dust();
    if (b.plan.ghostly) return;
    const heavy = b.plan.heavyLand;
    dust.ring(b.x, y + 0.05, b.z, 0.3 * k, (heavy ? 2.4 : 1.4) * k, heavy ? 0.7 : 0.5, 0xc8b89a, heavy ? 0.55 : 0.4);
    dust.puff(b.x, y + 0.1, b.z, { count: heavy ? 8 : 5, spread: (heavy ? 1.2 : 0.7) * k, up: 0.4, size: (heavy ? 0.8 : 0.5) * k, grow: 1.4, life: heavy ? 1.0 : 0.7, color: 0xcdbfa4, opacity: heavy ? 0.5 : 0.38 }, this.seed += 2.1);
    if (heavy && this.env.quality !== 'low') dust.chips(b.x, y + 0.05, b.z, Math.round(6 * k), 4 * k, this.seed);
    if (lvl > 0) this.env.audio.thud(heavy ? k : k * 0.6, lvl);
    if (heavy && lvl > 0.3) this.env.shake(Math.min(0.5, 0.18 * k * lvl), 0.8);
  }
}
