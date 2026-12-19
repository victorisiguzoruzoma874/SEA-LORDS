import { describe, expect, it } from 'vitest';
import { ENEMIES, WEAPONS, decodeAppearance, type HitEvent } from '@ahoy/shared';
import { clipImpactU } from './characters/poses';
import { addHitFeedback, attackClip, enemyAttackClip, enemyAttackClipFor, CREW_ACCENT, PALADIN_ARCHETYPES, enemyLook, newFx, propFor, reactionClip, showHealthBar, stancePose, stepFx, timeScale } from './combat-anim';

const hit = (o: Partial<HitEvent> = {}): HitEvent => ({ t: 'combat_hit', attackerId: 'a', targetId: 'b', targetKind: 'enemy', damage: 10, crit: false, blocked: false, parried: false, guardBroken: false, staggered: false, knockback: 0, killed: false, ...o });

describe('clips', () => {
  it('picks a clip per family and finishers escalate', () => {
    expect(attackClip(WEAPONS.cutlass_t1, 0).pose).toBe('slash');
    expect(attackClip(WEAPONS.dagger_t1, 0).pose).toBe('stab');
    expect(attackClip(WEAPONS.dagger_t1, 2).pose).toBe('lunge');
    expect(propFor(WEAPONS.cutlass_t1)).toBe('cutlass'); expect(propFor(WEAPONS.dagger_t3)).toBe('dagger');
  });
  it('faster weapons animate faster, all clips are playable lengths', () => {
    expect(attackClip(WEAPONS.dagger_t4, 0).sec).toBeLessThan(attackClip(WEAPONS.cutlass_t4, 0).sec);
    for (const w of Object.values(WEAPONS)) { const c = attackClip(w, 0); expect(c.sec).toBeGreaterThanOrEqual(0.22); expect(c.sec).toBeLessThan(2); }
  });
  it('enemy clips land their cut at the server strike (windup)', () => {
    const impact: Record<string, number> = { slash: 0.4, stab: 0.34, lunge: 0.34 };
    for (const e of Object.values(ENEMIES)) for (const a of e.attacks) {
      const c = enemyAttackClip(a);
      expect(c.sec * impact[c.pose], `${e.id}.${a.id}`).toBeCloseTo(a.windupSec, 1);
    }
    expect(enemyAttackClip(ENEMIES.brute.attacks[0]).pose).toBe('slash');
    expect(enemyAttackClip(ENEMIES.beast.attacks[1]).pose).toBe('lunge');
  });
  it('reactions: kill > parry > stagger > block > none; guard only for guard weapons', () => {
    expect(reactionClip(hit({ killed: true, staggered: true }))).toMatchObject({ pose: 'fall', hold: true });
    expect(reactionClip(hit({ parried: true, blocked: true }))?.pose).toBe('parry');
    expect(reactionClip(hit({ staggered: true }))?.pose).toBe('stagger');
    expect(reactionClip(hit({ guardBroken: true }))?.pose).toBe('stagger');
    expect(reactionClip(hit({ blocked: true }))?.pose).toBe('parry');
    expect(reactionClip(hit())).toBeNull();
    expect(stancePose(WEAPONS.cutlass_t1, true)).toBe('guard'); expect(stancePose(WEAPONS.dagger_t1, true)).toBeNull(); expect(stancePose(WEAPONS.cutlass_t1, false)).toBeNull();
  });
});

describe('enemy looks', () => {
  it('are deterministic, valid and follow the kit', () => {
    for (const e of Object.values(ENEMIES)) {
      const a = enemyLook('e1', e.kit), b = enemyLook('e1', e.kit);
      expect(a).toBe(b); const d = decodeAppearance(a); expect(d.build).toBe(e.kit.build); expect(d.eyepatch).toBe(e.kit.mask ? 1 : 0);
    }
    expect(enemyLook('e1', ENEMIES.raider.kit)).not.toBe(enemyLook('e2', ENEMIES.raider.kit));
  });
});

describe('hit feedback', () => {
  it('shows damage numbers, crits, blocks and parries; shakes harder when the player is hurt', () => {
    const fx = newFx();
    addHitFeedback(fx, hit({ damage: 12.4 }), { x: 0, z: 0 }, true, false);
    addHitFeedback(fx, hit({ damage: 30, crit: true }), { x: 0, z: 0 }, true, false);
    addHitFeedback(fx, hit({ blocked: true, damage: 0 }), { x: 0, z: 0 }, false, true);
    addHitFeedback(fx, hit({ parried: true, damage: 0 }), { x: 0, z: 0 }, false, true);
    expect(fx.texts.map((t) => t.text)).toEqual(['12', '30', 'BLOCK', 'PARRY']);
    expect(fx.texts[1].kind).toBe('crit');
    expect(fx.hitStop).toBeGreaterThan(0.05);
    const hurt = newFx(); addHitFeedback(hurt, hit({ damage: 9, targetKind: 'player' }), { x: 0, z: 0 }, false, true);
    expect(hurt.shake).toBeGreaterThan(0.3); expect(hurt.texts[0].kind).toBe('hurt');
  });
  it('decays, expires, caps the pile, and hit-stop slows time briefly', () => {
    const fx = newFx(); for (let i = 0; i < 40; i++) addHitFeedback(fx, hit({ damage: 5 }), { x: 0, z: 0 }, true, false);
    expect(fx.texts.length).toBeLessThanOrEqual(24); expect(timeScale(fx)).toBeLessThan(0.5);
    stepFx(fx, 0.2); expect(timeScale(fx)).toBe(1); stepFx(fx, 2); expect(fx.texts).toHaveLength(0); expect(fx.shake).toBe(0); expect(fx.flash.size).toBe(0);
  });
  it('health bars only for hurt or engaged enemies', () => {
    const v = { id: 'x', archetype: 'raider', x: 0, z: 0, heading: 0, hp: 60, maxHp: 60, state: 'idle' } as const;
    expect(showHealthBar(v)).toBe(false); expect(showHealthBar({ ...v, hp: 30 })).toBe(true);
    expect(showHealthBar({ ...v, state: 'attack' })).toBe(true); expect(showHealthBar({ ...v, state: 'dead' })).toBe(false);
  });
});

describe('boarding-fight crews', () => {
  const want: Record<string, Record<string, string>> = {
    boarder: { slash: 'slash', lunge: 'stab' }, boarder_stabber: { stab: 'bayonetStab', stab_double: 'daggerStab' }, boarder_brute: { overhead: 'axeDown', sweep: 'axeBackhand' },
    ship_captain: { cleave: 'axeDown', combo: 'axeCombo', backhand: 'axeBackhand', spin: 'axeSpin', kick: 'axeKick', leap: 'axeLeap' },
  };
  it('every attack plays its own clip, stretched so the blow lands at the server strike', () => {
    for (const [arch, m] of Object.entries(want)) for (const a of ENEMIES[arch]!.attacks) {
      const c = enemyAttackClipFor(arch, a);
      expect(c.pose, `${arch}.${a.id}`).toBe(m[a.id]);
      const imp = c.pose === 'slash' ? 0.4 : c.pose === 'stab' ? 0.34 : clipImpactU(c.pose);
      expect(c.sec * imp, `${arch}.${a.id}`).toBeCloseTo(Math.max(0.2, a.windupSec), 5);
    }
  });
  it('other enemies keep enemyAttackClip', () => {
    for (const e of Object.values(ENEMIES)) if (!want[e.id] && !PALADIN_ARCHETYPES.has(e.id)) for (const a of e.attacks) expect(enemyAttackClipFor(e.id, a)).toEqual(enemyAttackClip(a));
  });
  it('island humans fight with the Paladin\'s captured clips', () => {
    const a = (id: string, atk: string) => enemyAttackClipFor(id, ENEMIES[id]!.attacks.find(x => x.id === atk)!).pose;
    expect(a('raider', 'slash')).toBe('slash'); expect(a('brute', 'overhead')).toBe('axeDown'); expect(a('stalker', 'ambush_stab')).toBe('daggerStab');
    expect(a('sentinel', 'shield_bash')).toBe('axeKick'); expect(a('elite', 'combo_a')).toBe('axeCombo'); expect(a('scavenger', 'jab')).toBe('bayonetStab');
  });
  it('boarding defenders flinch on any damage and reel when staggered; island enemies are unchanged', () => {
    expect(reactionClip(hit(), true)?.pose).toBe('hitReact');
    expect(reactionClip(hit({ staggered: true }), true)?.pose).toBe('reactLarge');
    expect(reactionClip(hit({ guardBroken: true }), true)?.pose).toBe('reactLarge');
    expect(reactionClip(hit({ killed: true }), true)).toMatchObject({ pose: 'fall', hold: true });
    expect(reactionClip(hit({ damage: 0 }), true)).toBeNull();
    expect(reactionClip(hit())).toBeNull(); expect(reactionClip(hit({ staggered: true }))?.pose).toBe('stagger');
  });
  it('the crew wears one accent, the others are hashed', () => {
    const k = ENEMIES.boarder!.kit;
    for (const id of ['bf:1', 'bf:2', 'bf:3']) expect(decodeAppearance(enemyLook(id, k, CREW_ACCENT)).accent).toBe(CREW_ACCENT);
  });
});
