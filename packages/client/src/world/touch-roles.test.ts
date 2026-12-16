import { describe, expect, it } from 'vitest';
import { LAND_BUTTONS } from '../ui/action-layout';
import { LAND_ROLES, ROLE_SLOTS, SLOTTED_ACTION_IDS, slotFor, toneOf } from './touch-roles';

describe('touch roles (same buttons on land and at sea)', () => {
  it('gives every sea slot exactly one land job, and no job twice', () => {
    expect(ROLE_SLOTS.sort()).toEqual(['autoFire', 'bow', 'port', 'sailDown', 'sailUp', 'starboard']);
    expect(new Set(Object.values(LAND_ROLES)).size).toBe(ROLE_SLOTS.length);
  });
  it('only maps actions the on-land kit really has', () => {
    const known = new Set(LAND_BUTTONS.map((b) => b.id));
    for (const id of SLOTTED_ACTION_IDS) expect(known.has(id)).toBe(true);
  });
  it('keeps Fight on the centre button', () => { expect(slotFor('combat-attack')).toBe('bow'); expect(slotFor('land:run')).toBeNull(); });
  it('picks a colour from the action class', () => {
    expect(toneOf('ctx-weapon ctx-round')).toBe('weapon');
    expect(toneOf('ctx-jump ctx-round')).toBe('jump');
    expect(toneOf('ctx-round')).toBe('plain');
    expect(toneOf()).toBe('plain');
  });
});
