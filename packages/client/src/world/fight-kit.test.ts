import { describe, expect, it } from 'vitest';
import { fightKit, shipCrewSpecs } from './crew';
import { FIGURE_POSES } from './characters/model-character';
import { CLIPS } from './characters/clip-data';
import type { ShipPublic } from '@ahoy/shared';

describe('armed NPCs', () => {
  it('the figure, not the generic model clips, plays repair and the fighting poses', () => {
    for (const p of ['repair', 'slash', 'stab', 'lunge', 'guard'] as const) expect(FIGURE_POSES.has(p)).toBe(true);
    expect(FIGURE_POSES.has('walk')).toBe(false);
  });
  it('the squat repair is baked from the files clip', () => expect(CLIPS.squatFiles.frames).toBeGreaterThan(10));
  it('a fighter has a spear or a sword, stable per id, both in the crowd', () => {
    const w = new Set<string>();
    for (let i = 0; i < 40; i++) { const k = fightKit(`x${i}`); expect(k).toEqual(fightKit(`x${i}`)); w.add(k.weapon); }
    expect([...w].sort()).toEqual(['cutlass', 'harpoon']);
  });
  it('an alert NPC ship arms its hands off the helm; a calm one does not', () => {
    const ship = (alert: ShipPublic['alert']) => ({ id: 'npc1', isNpc: true, shipClass: 'sloop', faction: 'npc', crew: [], alert }) as unknown as ShipPublic;
    const calm = shipCrewSpecs(ship('calm'), null, false, 0), hot = shipCrewSpecs(ship('alert'), null, false, 0);
    expect(calm.every(s => !s.weapon)).toBe(true);
    for (const s of hot) expect(!!s.weapon).toBe(s.station !== 'helm');
    expect(hot.filter(s => s.weapon).every(s => s.pose === 'slash')).toBe(true);
  });
});
