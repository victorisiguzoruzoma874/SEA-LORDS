import { describe, expect, it } from 'vitest';
import { MERCHANT_SELL_MULT } from '../balance.js';
import { ISLANDS, groundY } from '../islands.js';
import { ITEM_BY_ID } from '../islands-mod/items.js';
import { buyItem, merchantById, sellItem, sellPrice, type BuyerCtx } from '../islands-mod/merchants.js';
import { emptyLandProgress } from '../mod/contract.js';
import { parseIslandsMessage } from '../mod/wire.js';
import { VOYAGE } from './config.js';
import { castCheck, fishingSpots, rollCatch, spotById } from './fishing.js';
import { VOYAGE_BAIT, VOYAGE_ROD } from './ids.js';

const F = VOYAGE.fishing;
const ctx = (gold: number, items: Record<string, number> = {}): BuyerCtx => ({ gold, materials: 0, level: 1, reputation: 0, land: { ...emptyLandProgress(), items } });
const seeded = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

describe('fish data', () => {
  it('has 3-5 fish types with distinct sell prices, all registered as fish cargo', () => {
    expect(F.fish.length).toBeGreaterThanOrEqual(3);
    expect(F.fish.length).toBeLessThanOrEqual(5);
    expect(new Set(F.fish.map(f => f.sell)).size).toBe(F.fish.length);
    expect(new Set(F.fish.map(f => f.id)).size).toBe(F.fish.length);
    for (const f of F.fish) expect(ITEM_BY_ID.get(f.id)).toMatchObject({ cargoKind: 'fish', sell: f.sell });
  });
  it('rarer fish are worth more', () => {
    const byWeight = [...F.fish].sort((a, b) => b.weight - a.weight);
    for (let i = 1; i < byWeight.length; i++) expect(byWeight[i]!.sell).toBeGreaterThan(byWeight[i - 1]!.sell);
  });
});

describe('rollCatch', () => {
  it('maps the low end of the roll to the commonest fish and the high end to no bite', () => {
    expect(rollCatch(() => 0)).toBe(F.fish[0]!.id);
    expect(rollCatch(() => 0.9999999)).toBeNull();
  });
  it('matches the configured weights over many casts', () => {
    const rng = seeded(7), n = 40000, got = new Map<string | null, number>();
    for (let i = 0; i < n; i++) { const k = rollCatch(rng); got.set(k, (got.get(k) ?? 0) + 1); }
    const total = F.nothingWeight + F.fish.reduce((a, x) => a + x.weight, 0);
    for (const f of F.fish) expect((got.get(f.id) ?? 0) / n).toBeCloseTo(f.weight / total, 1);
    expect((got.get(null) ?? 0) / n).toBeCloseTo(F.nothingWeight / total, 1);
  });
});

describe('castCheck', () => {
  it('names the missing thing and where to get it', () => {
    expect(castCheck({})).toMatchObject({ ok: false, reason: expect.stringMatching(/rod.*Merchants/) });
    expect(castCheck({ [VOYAGE_ROD]: 1 })).toMatchObject({ ok: false, reason: expect.stringMatching(/bait.*Merchants/) });
    expect(castCheck({ [VOYAGE_ROD]: 1, [VOYAGE_BAIT]: 1 })).toEqual({ ok: true });
  });
});

describe('fishing spots', () => {
  it('has unique ids, sits on dry ground and covers several islands', () => {
    const spots = fishingSpots();
    expect(new Set(spots.map(s => s.id)).size).toBe(spots.length);
    expect(new Set(spots.map(s => s.islandId)).size).toBeGreaterThanOrEqual(2);   // every island has a pier
    for (const s of spots) expect(groundY(s.x, s.z), s.id).toBeGreaterThan(0.2);
    expect(spotById(spots[0]!.id)).toBe(spots[0]);
    expect(spotById('nope')).toBeUndefined();
  });
});

describe('merchants: tackle and fish', () => {
  const fisher = merchantById('merch_saltborn')!, qm = fisher;
  it('the Saltborn landing trader sells a rod once and bait by the unit at the configured prices', () => {
    const r = buyItem(fisher, VOYAGE_ROD, 1, 1, ctx(100));
    expect(r.ok && r.value.gold).toBe(100 - F.rodPrice);
    expect(buyItem(fisher, VOYAGE_ROD, 1, 1, ctx(100, { [VOYAGE_ROD]: 1 }))).toMatchObject({ ok: false, reason: 'already owned' });
    const b = buyItem(fisher, VOYAGE_BAIT, 5, F.baitStock, ctx(100));
    expect(b.ok && b.value.gold).toBe(100 - 5 * F.baitPrice);
    expect(buyItem(fisher, VOYAGE_ROD, 1, 1, ctx(F.rodPrice - 1))).toMatchObject({ ok: false, reason: 'not enough gold' });
  });
  it('the landing trader pays the configured price for every fish and refuses anything else', () => {
    for (const f of F.fish) {
      expect(sellPrice(qm, f.id)).toBe(Math.floor(f.sell * MERCHANT_SELL_MULT));
      const r = sellItem(qm, f.id, 3, ctx(10, { [f.id]: 3 }));
      expect(r.ok && r.value.gold).toBe(10 + 3 * Math.floor(f.sell * MERCHANT_SELL_MULT));
      expect(r.ok && r.value.land.items[f.id]).toBeUndefined();
    }
    expect(sellItem(qm, F.fish[0]!.id, 1, ctx(0))).toMatchObject({ ok: false, reason: 'not enough items' });
  });
  it('prices climb with rarity at the counter too', () => {
    const p = F.fish.map(f => sellPrice(qm, f.id));
    expect(p).toEqual([...p].sort((a, b) => a - b));
  });
});

describe('wire', () => {
  it('parses a cast and rejects junk', () => {
    expect(parseIslandsMessage({ t: 'isl_fish', spot: 'fishspot_x1' })).toEqual({ t: 'isl_fish', spot: 'fishspot_x1' });
    expect(parseIslandsMessage({ t: 'isl_fish' })).toBeNull();
    expect(parseIslandsMessage({ t: 'isl_fish', spot: 'a b; drop' })).toBeNull();
    expect(parseIslandsMessage({ t: 'isl_fish', spot: 'x'.repeat(200) })).toBeNull();
  });
});
