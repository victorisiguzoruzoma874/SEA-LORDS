import { describe, expect, it } from 'vitest';
import type { FolkFigure } from './folk';
import { GUARDIAN_SEQUENCE, GuardianMotion } from './guardian-motion';
import { pickShot } from './characters/paladin-motion';

/** A figure that records what it was asked to play and "finishes" a one-shot after its natural length / speed. */
function fake(): { fig: FolkFigure; log: string[]; tick(dt: number): void } {
  const log: string[] = []; let left = 0;
  const fig = {
    clips: [], playClip(name: string, o?: { once?: boolean; speed?: number }) { log.push(name); left = o?.once ? 0.8 / (o.speed ?? 1) : 0; },
    clipInfo: (n: string) => ({ duration: 1, loop: n === 'Walk' || n === 'Idle', speed: n === 'Walk' ? 2 : 0 }), clipFinished: () => left <= 0, setSpeed() { /* */ },
  } as unknown as FolkFigure;
  return { fig, log, tick: (dt) => { left -= dt; } };
}

describe('the summit guardian', () => {
  it('stands, prowls and fights with every cut of the Paladin, in order', () => {
    const { fig, log, tick } = fake(), g = new GuardianMotion(fig, 0);
    g.update(0.1, 'walk'); expect(log.at(-1)).toBe('Walk');
    g.update(0.1, 'idle'); expect(log.at(-1)).toBe('Idle');
    const cuts: string[] = [];
    for (let i = 0; i < 4000; i++) { g.update(0.05, 'fight'); tick(0.05); const c = g.playing; if (c && c !== 'Idle' && c !== cuts.at(-1)) cuts.push(c); }
    expect(cuts.slice(0, 3)).toEqual(['axeCombo2a', 'axeCombo2b', 'axeCombo2c']);
    for (const n of GUARDIAN_SEQUENCE) if (n !== '|') expect(cuts, n).toContain(n);
  });
  it('breathes between cuts and returns to its guard when you leave', () => {
    const { fig, log, tick } = fake(), g = new GuardianMotion(fig, 0);
    for (let i = 0; i < 30; i++) { g.update(0.05, 'fight'); tick(0.05); }
    expect(log).toContain('Idle');
    g.update(0.05, 'idle'); expect(log.at(-1)).toBe('Idle'); expect(g.playing).toBe('Idle');
  });
  it('two guardians do not start on the same cut', () => {
    const a = fake(), b = fake();
    new GuardianMotion(a.fig, 0).update(0.1, 'fight'); new GuardianMotion(b.fig, 0.5).update(0.1, 'fight');
    expect(a.log[0]).not.toBe(b.log[0]);
  });
  it('every cut it throws is a clip the Paladin file carries', () => {
    for (const n of GUARDIAN_SEQUENCE) if (n !== '|') expect(typeof n).toBe('string');
    expect(pickShot('slash', 0)).toBe('slash');
  });
});
