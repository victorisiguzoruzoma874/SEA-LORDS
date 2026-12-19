import { describe, expect, it } from 'vitest';
import { FOUND_WEAPONS, emptyLandProgress, type LandProgress } from '../mod/contract.js';
import { WEAPONS } from './weapons.js';
import { WEAPON_ECONOMY } from '../balance.js';
import { MERCHANTS, buyItem, merchantById, validateMerchantData } from '../islands-mod/merchants.js';
import { ITEM_BY_ID } from '../islands-mod/items.js';
import { STARTER_GEAR_KEY, loadoutSlots, normalizeWeapons, withStarterGear, ownedTier, ownsWeapon, startingWeapon, weaponSources } from './loadout.js';

const land = (o: Partial<LandProgress> = {}): LandProgress => ({ ...emptyLandProgress(), ...o });

describe('normalizeWeapons', () => {
  it('is a no-op (same object) for consistent state', () => {
    const p = land({ items: { dagger_t1: 1 }, weaponTiers: { dagger: 1 }, equipped: 'dagger_t1' });
    expect(normalizeWeapons(p)).toBe(p);
  });
  it('clamps duplicate weapon items to one and raises tiers to the items held', () => {
    const n = normalizeWeapons(land({ items: { dagger_t1: 2, ration: 5 } }));
    expect(n.items.dagger_t1).toBe(1);
    expect(n.items.ration).toBe(5);
    expect(n.weaponTiers.dagger).toBe(1);
  });
  it('drops an equipped weapon the player does not own', () => {
    expect(normalizeWeapons(land({ equipped: 'dagger_t1' })).equipped).toBeUndefined();
    expect(normalizeWeapons(land({ equipped: 'cutlass_t2', weaponTiers: { cutlass: 1 }, items: { cutlass_t1: 1 } })).equipped).toBeUndefined();
    expect(normalizeWeapons(land({ equipped: 'cutlass_t1', items: { cutlass_t1: 1 } })).equipped).toBe('cutlass_t1');
  });
});

describe('loadoutSlots', () => {
  it('shows every family even with nothing owned, never inventing a weapon', () => {
    const s = loadoutSlots(land(), { level: 1 });
    expect(s.map(x => x.family)).toEqual(['dagger', 'cutlass', ...FOUND_WEAPONS.map(id => WEAPONS[id].family)]);
    for (const x of s.slice(0, 2)) { expect(x.weapon).toBeNull(); expect(x.state).toBe('empty'); expect(x.sources.length).toBeGreaterThan(0); }
    expect(s.find(x => x.family === 'sword')).toMatchObject({ weapon: null, state: 'locked' });
    expect(startingWeapon(land())).toBeNull();
  });
  it('marks owned vs equipped, and the best tier per family', () => {
    const p = land({ items: { dagger_t1: 1, cutlass_t1: 1 }, weaponTiers: { dagger: 1, cutlass: 3 }, equipped: 'cutlass_t3' });
    const s = loadoutSlots(p, { level: 1 });
    expect(s.map(x => x.state)).toEqual(['owned', 'equipped', ...FOUND_WEAPONS.map(() => 'locked')]);
    expect(s[1].weapon).toBe('cutlass_t3');
    expect(ownedTier(p, 'cutlass')).toBe(3);
  });
  it('lists only sources that really exist: merchants selling it', () => {
    const dag = weaponSources('dagger', land(), { level: 1 });
    expect(dag.filter(x => x.kind === 'merchant').length).toBe(MERCHANTS.filter(m => m.stock.some(l => l.item === 'dagger_t1')).length);
    expect(dag.some(x => x.kind === 'mission')).toBe(false);
  });
});

describe('buying weapons from merchants', () => {
  const m = merchantById('merch_saltborn')!;
  const ctx = (gold: number, l = land(), level = 1) => ({ gold, materials: 0, level, reputation: 0, land: l });
  it('data is valid and weapon items are single-stack, persistent, unsellable', () => {
    expect(validateMerchantData()).toEqual([]);
    for (const id of ['dagger_t1', 'cutlass_t1']) { const d = ITEM_BY_ID.get(id)!; expect(d.category).toBe('weapon'); expect(d.stack).toBe(1); expect(d.persistent).toBe(true); expect(d.sell).toBe(0); }
  });
  it('charges the balance price once, grants the item, and refuses a second purchase', () => {
    const r = buyItem(m, 'dagger_t1', 1, 1, ctx(100));
    expect(r.ok && r.value.gold).toBe(100 - WEAPON_ECONOMY.price.dagger);
    if (!r.ok) throw new Error('unreachable');
    expect(r.value.land.items.dagger_t1).toBe(1);
    expect(buyItem(m, 'dagger_t1', 1, 1, ctx(100, r.value.land))).toMatchObject({ ok: false, reason: 'already owned' });
    expect(buyItem(m, 'dagger_t1', 2, 1, ctx(1000))).toMatchObject({ ok: false });   // qty 2 of a single-stack item
  });
  it('refuses when broke, and when the player already holds that weapon upgraded', () => {
    expect(buyItem(m, 'cutlass_t1', 1, 1, ctx(WEAPON_ECONOMY.price.cutlass - 1))).toMatchObject({ ok: false, reason: 'not enough gold' });
    expect(buyItem(m, 'cutlass_t1', 1, 1, ctx(500, land({ weaponTiers: { cutlass: 2 } })))).toMatchObject({ ok: false, reason: 'already owned' });
  });
});
