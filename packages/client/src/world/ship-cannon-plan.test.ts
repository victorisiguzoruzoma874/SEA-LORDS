import { describe, expect, it } from 'vitest';
import { GUN_MUZZLE_OUT, SHIP_CLASSES, hullInfo, type ShipClassId } from '@ahoy/shared';
import { gunMounts } from './ship-cannon-plan';

describe('ship cannon mounts', () => {
  for (const id of Object.keys(SHIP_CLASSES) as ShipClassId[]) {
    const h = hullInfo(id), s = SHIP_CLASSES[id], mounts = gunMounts(h, h.deckAt);
    it(`${id}: one mount per gun, muzzles just outside the hull, breeches clear of the keel walkway`, () => {
      expect(mounts).toHaveLength(s.gunsPerSide * 2 + s.bowGuns);
      for (const m of mounts.filter(m => m.side !== 'bow')) {
        const muzzle = Math.abs(m.x) + m.len / 2, rail = h.halfBeamAt(m.z);
        expect(muzzle).toBeCloseTo(rail + GUN_MUZZLE_OUT, 5);
        expect(Math.abs(m.x) - m.len / 2).toBeGreaterThan(0.5);        // never reaches the centreline
        expect(Math.sin(m.yaw)).toBeCloseTo(Math.sign(m.x), 5);         // the muzzle points to the gun's own side
      }
    });
    it(`${id}: no gun stands in a mast, the wheel or the castle's stairs`, () => {
      for (const m of mounts) {
        const along = Math.abs(Math.sin(m.yaw)) > 0.5;                         // broadside: long in x
        const hx = (along ? m.len / 2 : 0.26 * m.len), hz = (along ? 0.26 * m.len : m.len / 2);
        const dist = (px: number, pz: number) => Math.hypot(Math.max(Math.abs(px - m.x) - hx, 0), Math.max(Math.abs(pz - m.z) - hz, 0));
        for (const mast of h.masts) expect(dist(0, mast.z), `${id} ${m.side}@${m.z.toFixed(1)} vs mast ${mast.z.toFixed(1)}`).toBeGreaterThan(mast.r + 0.3);
        expect(dist(0, h.wheel.z)).toBeGreaterThan(h.wheel.r + 0.3);
        if (h.castle) expect(m.z - hz).toBeGreaterThan(h.castle.z1 + 0.4);        // forward of the castle wall (its stairs run in front of it)
      }
    });
    it(`${id}: the guns stand on the deck and no two of one side overlap`, () => {
      for (const m of mounts) expect(m.y).toBeCloseTo(h.deckAt(m.z), 6);
      const port = mounts.filter(m => m.side === 'port').map(m => m.z).sort((a, b) => a - b);
      for (let i = 1; i < port.length; i++) expect(port[i]! - port[i - 1]!).toBeGreaterThan(1.8);
    });
  }
});
