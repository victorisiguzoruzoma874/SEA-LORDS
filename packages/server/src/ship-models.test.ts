// Ship looks: every ship at sea, the player's and the enemy's, is the procedural hull in one of the sixteen designs
// (Ivory Voyager .. Ember Phoenix). Model designs were removed; their power comes from the class alone.
import { describe, expect, it } from 'vitest';
import { NPC_SHIP_DESIGNS, SHIP_CLASSES, SHIP_CLASS_ORDER, SHIP_DESIGNS, SHIP_DESIGN_IDS, SHIP_MODELS, isShipDesign, npcShipDesign, shipModel } from '@ahoy/shared';
import { Game } from './game.js';

describe('ship designs', () => {
  it('are exactly the sixteen procedural designs, Ivory Voyager to Ember Phoenix', () => {
    expect(SHIP_DESIGN_IDS).toHaveLength(16);
    expect(SHIP_DESIGNS.classic.name).toBe('Ivory Voyager');
    expect(SHIP_DESIGNS.ember.name).toBe('Ember Phoenix');
    expect(Object.keys(SHIP_MODELS)).toEqual([]);
    for (const id of SHIP_DESIGN_IDS) expect(shipModel(id)).toBeNull();
  });
  it('no longer accept the removed model designs (saved choices fall back to the default)', () => {
    for (const id of ['classic_galleon', 'crimson_raider', 'emerald_viper', 'phantom_wraith', 'royal_sovereign', 'pirate_galleon', 'black_corsair', 'pinnace']) expect(isShipDesign(id)).toBe(false);
    expect(isShipDesign('classic')).toBe(true);
  });
  it('enemy ships sail under the same sixteen designs, stable per ship, and spread across them', () => {
    expect([...NPC_SHIP_DESIGNS]).toEqual([...SHIP_DESIGN_IDS]);
    const seen = new Set<string>();
    for (let i = 0; i < 400; i++) { const d = npcShipDesign(`npc_${i}`); expect(isShipDesign(d)).toBe(true); expect(npcShipDesign(`npc_${i}`)).toBe(d); seen.add(d); }
    expect(seen.size).toBeGreaterThanOrEqual(12);
  });
  it('spawned NPC ships carry one of them in every class and keep their class power', () => {
    const game = new Game({ now: () => 1_800_000_000_000, log: () => {} });
    let prevHull = 0;
    for (const cls of SHIP_CLASS_ORDER) {
      const s = game.world.spawnNpc(1_800_000_000_000, cls);
      expect(isShipDesign(s.shipDesign)).toBe(true);
      expect(s.maxHull).toBeGreaterThanOrEqual(prevHull); prevHull = s.maxHull;
      expect(SHIP_CLASSES[cls].length).toBeGreaterThan(0);
    }
  });
});
