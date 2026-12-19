import { describe, expect, it } from 'vitest';
import { shipCrewSpecs } from './crew';
import type { ShipPublic } from '@ahoy/shared';

const crew = [
  { id: 'me', look: 1, isCaptain: true, station: 'helm' },
  { id: 'npc-a', look: 2, isNpc: true, station: 'repair' },
  { id: 'npc-b', look: 3, isNpc: true, station: 'cannons' },
];
const ship = (isNpc: boolean) => ({ id: 's1', isNpc, shipClass: 'sloop', faction: 'saltborn', crew }) as unknown as ShipPublic;

describe('the Void Pirates are your own ship\'s NPC sailors, and only those', () => {
  it('your ship: every NPC sailor is a pirate, you and other players are not', () => {
    const specs = shipCrewSpecs(ship(false), 'me', true, 0, true);
    expect(specs.find(s => s.id === 'me')!.pirate).toBeFalsy();
    expect(specs.filter(s => s.id.startsWith('npc')).every(s => s.pirate)).toBe(true);
    expect(specs.every(s => !s.foe)).toBe(true);
  });
  it('another player\'s ship: its NPC sailors are Void Pirates too, its humans are not', () => {
    const specs = shipCrewSpecs(ship(false), 'me', false, 0, false);
    expect(specs.filter(s => s.id.startsWith('npc')).every(s => s.pirate)).toBe(true);
    expect(specs.find(s => s.id === 'me')!.pirate).toBeFalsy();
  });
  it('NPC (enemy) ships stay Paladins', () => {
    const specs = shipCrewSpecs(ship(true), 'me', false, 0, false);
    expect(specs.every(s => s.foe && !s.pirate)).toBe(true);
    expect(shipCrewSpecs({ ...ship(true), crew: [] } as ShipPublic, null, false, 0, false).every(s => s.foe && !s.pirate)).toBe(true);
  });
});
