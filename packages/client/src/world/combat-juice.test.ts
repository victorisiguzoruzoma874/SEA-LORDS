import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CombatJuice } from './combat-juice';
import { ENEMIES } from '@ahoy/shared';
import { HAPTIC, SHAKE_FREQ, damageAngle, heartbeatGap, hurtFeel, lowHealth, slowMoScale, strikeFeel } from './combat-feel';
import { bossVoice, creatureFx, earshot, surfaceOf } from './creature-fx-plan';
import { CreatureFx, type CreatureEnv } from './creature-fx';
import { impactStyle } from './impact-plan';
import { staggerForce, staggerPlan } from './hit-fx-plan';
import { slashStyle } from './slash-plan';
import { newFx, slowMotion, stepFx, timeScale } from './combat-anim';
import { ShakeBus, PunchBus } from './camera-shake';

describe('combat feel (combat-feel.ts)', () => {
  it('a bigger blow hurts more: stronger flash, shake and recoil, capped', () => {
    const small = hurtFeel(5, 100, 'blade'), big = hurtFeel(40, 100, 'blade');
    expect(big.flash).toBeGreaterThan(small.flash); expect(big.shake).toBeGreaterThan(small.shake); expect(big.recoil).toBeGreaterThan(small.recoil);
    const huge = hurtFeel(10_000, 100, 'boss');
    expect(huge.flash).toBeLessThanOrEqual(0.85); expect(huge.shake).toBeLessThanOrEqual(0.75); expect(huge.recoil).toBeLessThanOrEqual(2.2);
  });
  it('each source has its own pattern, pulse and hue; a blocked blow never flashes red', () => {
    expect(hurtFeel(20, 100, 'boss').pattern).toBe('boss'); expect(hurtFeel(20, 100, 'boss').haptic).toBe('boss');
    expect(hurtFeel(20, 100, 'grab').haptic).toBe('grab'); expect(hurtFeel(20, 100, 'magic').pattern).toBe('blast');
    expect(hurtFeel(20, 100, 'ghost').vignetteHue).toBe('ghost'); expect(hurtFeel(20, 100, 'magic').vignetteHue).toBe('magic');
    const b = hurtFeel(30, 100, 'blade', true); expect(b.flash).toBe(0); expect(b.haptic).toBe('block');
  });
  it('the axe hits heavier than the sword; kills, crits and parries punch in; only the big moments slow time', () => {
    expect(strikeFeel('hit', 'axe', false).shakeMul).toBeGreaterThan(strikeFeel('hit', 'sword', false).shakeMul);
    expect(strikeFeel('hit', 'axe', false).pattern).toBe('heavy'); expect(strikeFeel('hit', 'sword', false).pattern).toBe('light');
    expect(strikeFeel('kill', 'sword', false).punch).toBeLessThan(0); expect(strikeFeel('crit', 'sword', false).punch).toBeLessThan(0);
    expect(strikeFeel('hit', 'sword', false).slowMo).toBe(0); expect(strikeFeel('kill', 'axe', false).slowMo).toBe(0);
    expect(strikeFeel('kill', 'axe', true).slowMo).toBeGreaterThan(0); expect(strikeFeel('parry', 'sword', false).slowMo).toBeGreaterThan(0);
    expect(strikeFeel('hit', 'axe', false, true).shakeMul).toBeGreaterThan(strikeFeel('hit', 'axe', false).shakeMul);   // the leap slam
  });
  it('slow motion drops at once and eases back to normal speed', () => {
    expect(slowMoScale(0, 1)).toBe(1); expect(slowMoScale(1, 1)).toBeCloseTo(0.3);
    let prev = 0; for (let left = 1; left >= 0; left -= 0.05) { const k = slowMoScale(left, 1); expect(k).toBeGreaterThanOrEqual(prev - 1e-9); prev = k; }
    const fx = newFx(); slowMotion(fx, 0.5); expect(timeScale(fx)).toBeLessThan(0.5);
    for (let i = 0; i < 40; i++) stepFx(fx, 1 / 60); expect(timeScale(fx)).toBe(1);
  });
  it('the damage arc points where the blow came from, relative to the camera', () => {
    expect(damageAngle({ x: 0, z: 5 }, { x: 0, z: 0 }, 0)).toBeCloseTo(0);              // ahead
    expect(damageAngle({ x: 5, z: 0 }, { x: 0, z: 0 }, 0)).toBeCloseTo(Math.PI / 2);    // to the right
    expect(Math.abs(damageAngle({ x: 0, z: -5 }, { x: 0, z: 0 }, 0))).toBeCloseTo(Math.PI);
    expect(damageAngle({ x: 5, z: 0 }, { x: 0, z: 0 }, Math.PI / 2)).toBeCloseTo(0);   // the camera turned to face it
  });
  it('low health warns from half health down and the heart races as it falls', () => {
    expect(lowHealth(51, 100)).toBe(0); expect(lowHealth(50, 100)).toBeGreaterThan(0); expect(lowHealth(30, 100)).toBeGreaterThan(lowHealth(50, 100));
    expect(lowHealth(5, 100)).toBe(1); expect(lowHealth(0, 100)).toBe(0);
    expect(heartbeatGap(1)).toBeLessThan(heartbeatGap(0));
  });
  it('every haptic pulse is short and within the motors\' range; the boss and grab are the strongest', () => {
    for (const [ms, a, b] of Object.values(HAPTIC)) { expect(ms).toBeGreaterThan(0); expect(ms).toBeLessThanOrEqual(400); expect(a).toBeLessThanOrEqual(1); expect(b).toBeLessThanOrEqual(1); }
    expect(HAPTIC.boss[1]).toBeGreaterThan(HAPTIC.light[1]);
    expect(SHAKE_FREQ.boss).toBeLessThan(SHAKE_FREQ.light);
  });
});

describe('camera buses', () => {
  it('the shake bus reports the strongest live source and its pattern, and forgets silent ones', () => {
    const b = new ShakeBus(); b.set('a', 0.2, 1.35); b.set('b', 0.6, 0.5);
    expect(b.level(0.01)).toBeCloseTo(0.6); expect(b.freq()).toBe(0.5);
    b.set('b', 0); expect(b.level(0.01)).toBeCloseTo(0.2); expect(b.freq()).toBe(1.35);
    expect(b.level(1)).toBe(0);   // expired
  });
  it('punches add up within a cap and are taken once', () => {
    const p = new PunchBus(); p.punch(-2); p.punch(-2); expect(p.drain()).toBe(-3); expect(p.drain()).toBe(0);
    p.punch(NaN); expect(p.drain()).toBe(0);
  });
});

describe('each creature keeps its own fight (creature-fx-plan.ts)', () => {
  it('wolves and tigers bite and pounce, primates grab, leap and pound, the wraith is a ghost', () => {
    expect(creatureFx('wolf', 'bite').hurt).toBe('bite');
    const lunge = creatureFx('tiger', 'lunge', 'pounce'); expect(lunge.airborne).toBe(true); expect(lunge.hurt).toBe('claw'); expect(lunge.heavyLand).toBe(true);
    expect(creatureFx('wolf_lesser', 'lunge', 'pounce').heavyLand).toBe(false);
    expect(creatureFx('gorilla', 'grab').hurt).toBe('grab'); expect(creatureFx('chimp', 'grab').hurt).toBe('grab');
    expect(creatureFx('gorilla', 'pound').heavyLand).toBe(true);
    expect(creatureFx('chimp', 'leap', 'pounce').airborne).toBe(true); expect(creatureFx('chimp', 'leap', 'pounce').heavyLand).toBe(false);
    expect(creatureFx('silverback', 'charge', 'charge').heavyLand).toBe(true);
    const w = creatureFx('wraith', 'swing'); expect(w.ghostly).toBe(true); expect(w.hurt).toBe('ghost'); expect(w.voice).toBe('wail');
    expect(creatureFx('croc', 'bite').hurt).toBe('bite');
  });
  it('a gorilla is heavier than a chimp and the Killer Croc heavier still', () => {
    expect(creatureFx('gorilla', 'grab').size).toBeGreaterThan(creatureFx('chimp', 'grab').size);
    expect(creatureFx('silverback', 'grab').size).toBeGreaterThan(creatureFx('gorilla', 'grab').size);
    expect(creatureFx('croc_brute', 'overhead_slam').size).toBeGreaterThan(creatureFx('gorilla', 'grab').size);
  });
  it('every attack of every enemy has a plan', () => {
    for (const def of Object.values(ENEMIES)) for (const a of def.attacks) {
      const p = creatureFx(def.id, a.id, a.kind as 'melee' | 'charge' | 'pounce');
      expect(p.size).toBeGreaterThan(0); expect(p.hurt).toBeTruthy(); expect(p.strike).toBeTruthy();
    }
  });
  it('bodies sound like what they are made of', () => {
    expect(surfaceOf('wraith')).toBe('ethereal'); expect(surfaceOf('sentinel')).toBe('armor'); expect(surfaceOf('croc_brute')).toBe('stone'); expect(surfaceOf('wolf')).toBe('flesh');
  });
  it('each boss keeps its own powers\' sound', () => {
    expect(bossVoice('boss_killer_croc', 'acid_spit').blast).toBe('acid');
    expect(bossVoice('boss_gorilla_king', 'seize').grab).toBe(true); expect(bossVoice('boss_gorilla_king', 'ground_pound').blast).toBe('earth');
    expect(bossVoice('boss_moonfang', 'claw_slash').strike).toBe('claw'); expect(bossVoice('boss_moonfang', 'moon_lance').blast).toBe('moon');
    expect(bossVoice('boss_blackwing_empress', 'radiant_nova').blast).toBe('lunar');
    expect(bossVoice('boss_wreck_captain', 'ghost_broadside').blast).toBe('ghost');
  });
  it('sound falls off with distance and bigger beasts carry further', () => {
    expect(earshot(1)).toBe(1); expect(earshot(1000)).toBe(0); expect(earshot(20, 2)).toBeGreaterThan(earshot(20, 0.5));
  });
});

describe('creature feedback runtime (creature-fx.ts)', () => {
  const make = () => {
    const calls: string[] = [];
    const rec = (n: string) => (..._a: unknown[]) => { calls.push(n); };
    const audio = new Proxy({}, { get: (_t, k) => rec(String(k)) }) as never;
    const dust = new Proxy({}, { get: (_t, k) => rec('dust.' + String(k)) }) as never;
    let shook = 0;
    const env: CreatureEnv = { audio, dust: () => dust, position: () => ({ x: 2, y: 0, z: 2 }), heading: () => 0, ground: () => 0, listener: () => ({ x: 0, z: 0 }), shake: (a) => { shook = Math.max(shook, a); }, quality: 'high' };
    return { fx: new CreatureFx(env), calls, shook: () => shook };
  };
  it('a tiger\'s pounce: roar at the wind-up, claw and launch dust at the strike, dust ring, thud and a jolt at the landing', () => {
    const { fx, calls, shook } = make();
    fx.telegraph('t1', 'tiger', 'lunge', 0.5);
    expect(calls).toContain('roar'); expect(fx.live()).toBe(1);
    fx.update(0.55); expect(calls).toContain('claw'); expect(calls).toContain('dust.puff');
    for (let i = 0; i < 30; i++) fx.update(0.05);
    expect(calls).toContain('dust.ring'); expect(calls).toContain('thud'); expect(shook()).toBeGreaterThan(0); expect(fx.live()).toBe(0);
  });
  it('a wraith wails and trails wisps; it never thuds', () => {
    const { fx, calls } = make();
    fx.telegraph('w', 'wraith', 'swing', 0.4); for (let i = 0; i < 40; i++) fx.update(0.05);
    expect(calls).toContain('wail'); expect(calls).toContain('dust.embers'); expect(calls).not.toContain('thud');
  });
  it('a crowd never grows the pool: old bookings are reused', () => {
    const { fx } = make();
    for (let i = 0; i < 100; i++) fx.telegraph('e' + i, 'wolf', 'bite', 1);
    expect(fx.live()).toBeLessThanOrEqual(16);
  });
});

describe('weapon identity in impacts and trails', () => {
  it('armour throws more sparks than flesh, a ghost none; the axe flashes bigger than the sword', () => {
    const flesh = impactStyle('hit', 1, false, 'high', 'flesh'), armor = impactStyle('hit', 1, false, 'high', 'armor'), ghost = impactStyle('hit', 1, false, 'high', 'ethereal');
    expect(armor.sparks).toBeGreaterThan(flesh.sparks); expect(ghost.sparks).toBe(0);
    expect(impactStyle('hit', 1, false, 'high', 'flesh', 1.3).flash).toBeGreaterThan(flesh.flash);
    expect(impactStyle('parry', 1, false, 'high', 'ethereal').sparks).toBeGreaterThan(0);   // steel on steel, whatever the body
  });
  it('the axe trail is warmer, broader and longer-lived than the sword\'s; an enemy\'s is dimmer', () => {
    const axe = slashStyle(0, 3, 1, 'axe'), sword = slashStyle(0, 3, 1, 'sword'), foe = slashStyle(0, 1, 1, 'sword', true);
    expect(axe.width).toBeGreaterThan(sword.width); expect(axe.life).toBeGreaterThan(sword.life); expect(axe.edge).not.toBe(sword.edge);
    expect(foe.alpha).toBeLessThan(sword.alpha);
  });
  it('a harder blow staggers further; heavy creatures rock less; the killing blow shoves hardest', () => {
    const base = staggerPlan(false, staggerForce({})), crit = staggerPlan(false, staggerForce({ crit: true, staggered: true }));
    expect(crit.step).toBeGreaterThan(base.step); expect(staggerPlan(true, 2).step).toBeLessThan(staggerPlan(false, 2).step);
    expect(staggerForce({ killed: true })).toBeGreaterThan(staggerForce({ crit: true }));
    expect(staggerPlan(false, 99).step).toBeLessThan(1);   // capped
  });
});

describe('the hurt edges only show at half health or less, and go off when health is back (combat-juice.ts)', () => {
  type V = { hp: number; maxHp: number } | null;
  const make = () => {
    // a few divs are all the overlay makes: a minimal fake document (no DOM library in this repo)
    const el = (): Record<string, unknown> => {
      const o: Record<string, unknown> = { style: { setProperty() {}, opacity: '', transform: '' }, className: '', textContent: '', children: [] as unknown[] };
      o.setAttribute = () => {}; o.append = (...c: unknown[]) => { (o.children as unknown[]).push(...c); }; o.remove = () => {};
      return o;
    };
    const doc = { createElement: el, defaultView: null } as unknown as Document;
    const host = { ...el(), ownerDocument: doc } as unknown as HTMLElement;
    (globalThis as { document?: unknown }).document ??= doc;
    let vitals: V = { hp: 100, maxHp: 100 };
    const fx = newFx();
    const audio = new Proxy({}, { get: () => () => {} }) as never;
    const enemies = { views: () => [{ id: 'w1', archetype: 'wolf', heading: 0 }], position: () => ({ x: 0, y: 1, z: 3 }), dustKit: () => new Proxy({}, { get: () => () => {} }), groundAt: () => 0, bleed: () => {} };
    const client = { fx, enemies, me: () => 'me', playerPos: () => ({ x: 0, z: 0 }), localFigure: () => null, onCombatEvent: undefined as unknown } as never;
    const camera = new THREE.PerspectiveCamera();
    const juice = new CombatJuice({ client, audio, camera, host, quality: 'high', vitals: () => vitals });
    const hit = (damage: number) => (client as { onCombatEvent: (e: unknown) => void }).onCombatEvent({ t: 'combat_hit', attackerId: 'w1', targetId: 'me', targetKind: 'player', damage, crit: false, blocked: false, parried: false, killed: false, attackId: 'bite' });
    return { juice, hit, set: (v: V) => { vitals = v; }, showing: () => juice.overlay!.showing() };
  };
  it('a hit above half health leaves the edges clear; at half or below they show', () => {
    const t = make(); t.juice.update(0.016);
    t.hit(20); t.set({ hp: 80, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(false);
    t.hit(25); t.set({ hp: 55, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(false);
    t.hit(10); t.set({ hp: 45, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(true);
  });
  it('a hit whose health arrived first still shows once at half or less', () => {
    const t = make(); t.juice.update(0.016);
    t.set({ hp: 40, maxHp: 100 }); t.juice.update(0.016); t.hit(60); t.juice.update(0.016); expect(t.showing()).toBe(true);
  });
  it('respawned aboard (no health to show) or healed above half: everything goes off at once', () => {
    const t = make(); t.set({ hp: 30, maxHp: 100 }); t.juice.update(0.016); t.hit(10); t.set({ hp: 20, maxHp: 100 }); t.juice.update(0.016);
    expect(t.showing()).toBe(true);
    t.set(null); t.juice.update(0.016); expect(t.showing()).toBe(false);                    // respawned on your ship
    t.set({ hp: 100, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(false); // back ashore at full health
    t.set({ hp: 30, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(true);
    t.set({ hp: 80, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(false);  // healed above half
    t.set({ hp: 0, maxHp: 100 }); t.juice.update(0.016); expect(t.showing()).toBe(false);   // killed
  });
});
