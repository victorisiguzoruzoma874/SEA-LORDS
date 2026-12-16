import { describe, expect, it } from 'vitest';
import { tiersFrom } from './combat-wiring';
import { staminaFrac, statusText } from './combat-hud';

describe('tiersFrom', () => {
  it('uses weaponTiers or the best held weapon item, whichever is higher', () => {
    expect(tiersFrom(undefined)).toEqual({});
    expect(tiersFrom({ weaponTiers: { cutlass: 2 }, items: { dagger_t1: 1, dagger_t3: 1, cutlass_t1: 1 } })).toEqual({ cutlass: 2, dagger: 3 });
    expect(tiersFrom({ weaponTiers: {}, items: { cutlass_t2: 0 } })).toEqual({});
  });
});
describe('status panel model', () => {
  it('shows the weapon name; stamina clamps', () => {
    expect(statusText({ weapon: 'Cutlass', hp: 1, stamina: 1, guarding: false })).toBe('Cutlass');
    expect(staminaFrac(150)).toBe(1); expect(staminaFrac(-5)).toBe(0); expect(staminaFrac(50)).toBe(0.5);
  });
});
