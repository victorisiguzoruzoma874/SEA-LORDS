import { describe, expect, it } from 'vitest';
import { deckLayoutFor, inDeckBounds, type ShipPublic, type YouFight } from '@ahoy/shared';
import { OnBoardController } from './onboard';

const ship = (id: string, shipClass: string, extra: Partial<ShipPublic> = {}) => ({ id, shipClass, sinking: false, crew: [], holes: [], x: 0, z: 0, heading: 0, ...extra }) as unknown as ShipPublic;
const fightOf = (phase: YouFight['phase'], extra: Partial<YouFight> = {}): YouFight => ({ shipId: 'enemy', phase, pos: [2.5, -1, 1.2], corr: 0, hp: 100, maxHp: 100, wave: 1, waves: 2, left: 5, ...extra });

function rig() {
  const sent: unknown[] = [];
  const store = { mode: 'sea', playerId: 'me', toast() {}, snapshot: null as unknown } as never as { mode: string; snapshot: unknown };
  const entities = { ownDrive: null as unknown, ownDeck: () => ({ vis: { length: 20 }, heading: 0 }), ownFigurePose: () => null };
  const camera = { yaw: 0, pitch: 0, firstPerson: false, enter() {} };
  const c = new OnBoardController(store as never, { send: (m: unknown) => sent.push(m) } as never, entities as never, camera as never, () => ({ x: 0, z: 1 }));
  const set = (fight: YouFight | null) => {
    store.snapshot = {
      ships: [ship('home', 'light_skiff'), ship('enemy', 'storm_brig')],
      you: { shipId: 'home', station: 'idle', swimmer: null, deck: { pos: [0, 0, 0], corr: 0, spot: null, holeId: null, arriveIn: 0, loading: false, atPost: false }, fight, ship: { ammo: 0, food: 0 } },
    };
  };
  return { c, set, sent, entities };
}

describe('OnBoardController on an enemy deck (boarding fight)', () => {
  it('walks the enemy ship from the server position in the live phases and sends deck_pos for it', () => {
    const { c, set, sent, entities } = rig();
    set(fightOf('fight'));
    c.preUpdate(0.05, 1000);
    const drive = entities.ownDrive as { x: number; z: number } | null;
    expect(drive).toBeTruthy();
    expect(drive!.x).toBeCloseTo(2.5, 2); expect(drive!.z).toBeCloseTo(-1, 2);
    expect(c.deckState).toBeNull();
    expect(sent.some((m) => (m as { t: string }).t === 'deck_pos')).toBe(true);
    for (const m of sent as { t: string; x: number; z: number }[]) if (m.t === 'deck_pos') expect(inDeckBounds('storm_brig', m.x, m.z)).toBe(true);
    expect(deckLayoutFor('storm_brig')).toBeTruthy();
  });
  it('does not walk during the leap (scripted) or after the fight, and snaps back on a correction', () => {
    const { c, set, entities } = rig();
    set(fightOf('leap'));
    c.preUpdate(0.05, 1000);
    expect(entities.ownDrive).toBeNull();
    set(fightOf('fight'));
    c.preUpdate(0.05, 1050);
    expect(entities.ownDrive).toBeTruthy();
    set(fightOf('fight', { corr: 1, pos: [-1, 3, 0] }));
    c.preUpdate(0.05, 1100);
    const d = entities.ownDrive as { x: number; z: number };
    expect(d.x).toBeCloseTo(-1, 2); expect(d.z).toBeCloseTo(3, 2);
    set(fightOf('victory'));
    c.preUpdate(0.05, 1150);
    expect(entities.ownDrive).toBeNull();
    set(null);
    c.preUpdate(0.05, 1200);
    // Back to your own deck: the walker restarts from the server's deck position (0, 0), not the enemy deck's.
    const back = entities.ownDrive as { x: number; z: number } | null;
    expect(back && Math.hypot(back.x, back.z)).toBeLessThan(0.5);
    expect(c.view).toBe('external'); // the view goes back to what it was before the fight
  });
});
