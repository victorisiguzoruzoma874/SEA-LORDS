import { describe, expect, it } from 'vitest';
import {
  ConversationPlanner, EXCHANGES, GREETINGS, exchangeFits, greetingFor, lineSeconds, pickExchange, talkContext,
  type Speaker, type SpeakerKind, type TalkContext,
} from './conversations.js';

const day: TalkContext = { place: 'deck', time: 'day', weather: 'fair' };
const sp = (id: string, x: number, z: number, kind: SpeakerKind = 'sailor', free = true): Speaker => ({ id, x, z, kind, free });

describe('deck talk', () => {
  it('has short lines, at least two to an exchange, all on deck', () => {
    for (const ex of EXCHANGES) {
      expect(ex.lines.length).toBeGreaterThanOrEqual(2);
      expect(ex.place).toBe('deck');
      for (const l of ex.lines) expect(l.length).toBeLessThanOrEqual(46);
    }
  });
  it('gives any two hands something to say at any hour, in any weather', () => {
    for (const time of ['morning', 'day', 'evening', 'night'] as const) for (const weather of ['fair', 'rain', 'storm'] as const)
      expect(pickExchange('sailor', 'sailor', { place: 'deck', time, weather }, 0.5)).not.toBeNull();
  });
  it('lets the captain open the orders and the hand answer', () => {
    const order = EXCHANGES.findIndex(e => e.opener?.[0] === 'captain');
    expect(exchangeFits(EXCHANGES[order], 'captain', 'sailor', day)).toBe(true);
    expect(exchangeFits(EXCHANGES[order], 'sailor', 'captain', day)).toBe(false);
  });
  it('greets by the hour and reads the sky', () => {
    expect(GREETINGS.sailor.map((_, i) => greetingFor('sailor', { ...day, time: 'evening' }, (i + 0.5) / GREETINGS.sailor.length))).toContain('Good evening, captain.');
    expect(talkContext('deck', 3, 0, 0).time).toBe('night');
    expect(talkContext('deck', 8, 0, 0).time).toBe('morning');
    expect(talkContext('deck', 13, 0.5, 0).weather).toBe('rain');
    expect(talkContext('deck', 19, 1, 0.6)).toMatchObject({ place: 'deck', time: 'evening', weather: 'storm' });
    expect(lineSeconds('Aye.')).toBeLessThan(lineSeconds('Hold faster than that!'));
  });
});

describe('conversation planner', () => {
  it('two neighbours talk, facing each other', () => {
    const p = new ConversationPlanner('t2');
    const folk = [sp('a', 0, 0), sp('b', 2, 1)];
    for (let t = 0; t < 6 && !p.active; t += 0.1) p.update(0.1, folk, day, { x: 0, z: 5 });
    expect(p.active).toBe(1);
    expect(p.facing('a')).toEqual({ x: 2, z: 1 });
    expect(p.facing('b')).toEqual({ x: 0, z: 0 });
    expect(p.lines()).toHaveLength(1);
  });
  it('breaks off when one walks away', () => {
    const p = new ConversationPlanner('t3');
    for (let t = 0; t < 6 && !p.active; t += 0.1) p.update(0.1, [sp('a', 0, 0), sp('b', 2, 0)], day, { x: 0, z: 5 });
    expect(p.active).toBe(1);
    p.update(0.1, [sp('a', 0, 0), sp('b', 30, 0)], day, { x: 0, z: 5 });
    expect(p.active).toBe(0);
  });
  it('is repeatable', () => {
    const run = () => {
      const p = new ConversationPlanner('same'), out: string[] = [];
      for (let t = 0; t < 40; t += 0.1) { p.update(0.1, [sp('a', 0, 0), sp('b', 2, 0)], day, { x: 0, z: 5 }); out.push(p.lines().map(l => l.text).join('|')); }
      return out;
    };
    expect(run()).toEqual(run());
  });
});
