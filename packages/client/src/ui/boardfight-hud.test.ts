import { describe, expect, it } from 'vitest';
import type { ShipPublic, YouFight } from '@ahoy/shared';
import { fightView, frac, phaseBanner, showsBars, statusLine, waveBanner } from './boardfight-hud';

const fight = (o: Partial<YouFight> = {}): YouFight => ({ shipId: 'n1', phase: 'fight', pos: [0, 0, 0], corr: 0, hp: 60, maxHp: 100, wave: 2, waves: 3, left: 4, ...o });

describe('boardfight hud helpers', () => {
  it('banners per phase', () => {
    expect(phaseBanner('leap')).toBe('BOARDING!');
    expect(phaseBanner('boss_intro')).toBe('THE CAPTAIN APPROACHES');
    expect(phaseBanner('victory')).toBe('CAPTAIN DOWN! SHIP CAPTURED');
    expect(phaseBanner('down')).toBe('YOU HAVE FALLEN');
    expect(phaseBanner('raid')).toBe('THEY ARE BOARDING YOUR SHIP');
    expect(phaseBanner('slaughter')).toBe('YOUR SHIP IS LOST');
    expect(phaseBanner('fight')).toBeNull();
  });
  it('wave banner only when the wave rises to 2+', () => {
    expect(waveBanner(1, 2)).toBe('Wave 2');
    expect(waveBanner(0, 1)).toBeNull();
    expect(waveBanner(2, 2)).toBeNull();
  });
  it('status and bars visibility', () => {
    expect(statusLine('approach')).toBe('Closing alongside...');
    expect(statusLine('leap')).toBe('Closing alongside...');
    expect(statusLine('fight')).toBe('');
    expect(showsBars('boss')).toBe(true);
    expect(showsBars('victory')).toBe(false);
  });
  it('frac clamps', () => {
    expect(frac(5, 0)).toBe(0);
    expect(frac(150, 100)).toBe(1);
    expect(frac(-3, 100)).toBe(0);
  });
  it('view uses the target ship totals and the boss', () => {
    const target = { id: 'n1', boardFight: { total: 8, boss: { hp: 30, maxHp: 120 } } } as unknown as ShipPublic;
    const v = fightView(fight(), target);
    expect(v.defenders).toBe('Defenders left 4 / 8');
    expect(v.wave).toBe('Wave 2/3');
    expect(v.hp.frac).toBeCloseTo(0.6);
    expect(v.boss?.name).toBe('Ship Captain');
    expect(v.boss?.frac).toBeCloseTo(0.25);
    expect(fightView(fight({ boss: undefined }), undefined).boss).toBeNull();
  });
});
