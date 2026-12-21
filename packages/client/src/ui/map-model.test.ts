import { describe, expect, it } from 'vitest';
import { ISLANDS, allCaves } from '@ahoy/shared';
import { controls } from '../state/controls';
import { landColor, mapMarkers, placeName, shallowColor, tileRect } from './map-model';

describe('map markers', () => {
  const m = mapMarkers();
  it('has all four bosses', () => {
    const bosses = m.filter((x) => x.kind === 'boss');
    expect(bosses.map((b) => b.name).sort()).toEqual([
      'Fenrath, the Moonfang Warlord', 'Gorgath, the Killer Croc', 'Gorrak, the Mound King', 'Mourniel, the Moonbound Oracle',
    ]);
  });
  it('lists every cave exactly once (boss lairs as bosses, the rest as caves)', () => {
    const caves = m.filter((x) => x.kind === 'cave').length, lairs = m.filter((x) => x.kind === 'boss' && x.id !== 'boss.saltwick_pit').length;
    expect(caves + lairs).toBe(allCaves().length);
  });
  it('has a merchant, landing and pier on every island', () => {
    for (const isl of ISLANDS) for (const k of ['merchant', 'landing', 'pier'] as const) expect(m.some((x) => x.kind === k && x.islandId === isl.id), `${isl.id} ${k}`).toBe(true);
  });
  it('keeps every marker finite', () => { for (const x of m) expect(Number.isFinite(x.x + x.z), x.id).toBe(true); });
});

describe('terrain colours', () => {
  it('goes from sand to snow-grey', () => {
    expect(landColor(0)[0]).toBeGreaterThan(200);
    expect(landColor(500)).toEqual(landColor(90));
  });
  it('fades the shelf out to the open sea', () => {
    expect(shallowColor(0).a).toBeGreaterThan(0.8);
    expect(shallowColor(20).a).toBe(0);
  });
  it('tiles cover the island and the shelf', () => {
    for (const isl of ISLANDS) { const t = tileRect(isl); expect(t.size).toBeGreaterThanOrEqual(isl.radius * 2.8); expect(t.x0 + t.size / 2).toBeCloseTo(isl.x, 5); }
  });
});

describe('keys', () => {
  it('M opens the map, I and Tab open the gear, Shift sprints', () => {
    expect(controls.matches('ui.map', 'KeyM')).toBe(true);
    expect(controls.matches('onfoot.equipment', 'KeyI')).toBe(true);
    expect(controls.matches('onfoot.equipment', 'Tab')).toBe(true);
    expect(controls.matches('onfoot.sprint', 'ShiftLeft')).toBe(true);
    expect(controls.matches('onfoot.sprint', 'ShiftRight')).toBe(true);
  });
});

describe('island names on the maps', () => {
  it('uses the names the game uses for the islands (the settlement names), on every island', () => {
    expect(ISLANDS.map(placeName)).toEqual(['Saltwick', 'Hushwater', 'Palmrest', 'Whisper Steps', 'Turtle Cove']);
    for (const isl of ISLANDS) expect(mapMarkers().find((x) => x.kind === 'pier' && x.islandId === isl.id)!.name).toBe(`${placeName(isl)} pier`);
  });
});
