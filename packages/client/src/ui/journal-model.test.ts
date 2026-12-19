import { describe, expect, it } from 'vitest';
import { applyEvent, emptyLandProgress, indexQuests, refresh, type QuestDef } from '@ahoy/shared';
import { journalView, opensNotice, trackerLine } from './journal-model';

// A small fixture chain: the game ships no quests at present (new NPCs and quests are to be added), so the journal is
// tested against quests defined here.
const FIRST: QuestDef = {
  id: 'test_first', name: 'First Steps', summary: 'Come ashore and speak to the trader.', autoStart: true,
  objectives: [
    { id: 'arrive', kind: 'visit', target: 'test_beach', text: 'Come ashore' },
    { id: 'greet', kind: 'talk', target: 'test_trader', text: 'Greet the trader', after: ['arrive'] },
  ],
  rewards: { gold: 10 },
};
const SECOND: QuestDef = {
  id: 'test_second', name: 'Second Steps', summary: 'Look about.', prerequisites: { quests: ['test_first'] },
  objectives: [{ id: 'look', kind: 'visit', target: 'test_cove', text: 'Visit the cove' }],
  rewards: { gold: 5 },
};
const D = indexQuests([FIRST, SECOND]);

describe('journal view', () => {
  it('shows the auto-started quest with its open objective and a reward preview', () => {
    const p = refresh(D, emptyLandProgress()).state;
    const v = journalView(D, p, i => i, id => id);
    expect(v.active.map(c => c.id)).toEqual(['test_first']);
    expect(v.active[0]!.objectives[0]!.open).toBe(true);
    expect(v.active[0]!.objectives[1]!.open).toBe(false);   // greet is gated by arrive
    expect(v.active[0]!.reward).toBe('10 gold');
    expect(trackerLine(v)).toBe('First Steps: Come ashore');
  });
  it('completed quests prompt a turn-in', () => {
    let p = refresh(D, emptyLandProgress()).state;
    p = applyEvent(D, p, { kind: 'visit', target: 'test_beach' }).state;
    p = applyEvent(D, p, { kind: 'talk', target: 'test_trader' }).state;
    const v = journalView(D, p, i => i, () => 'the trader');
    expect(v.ready.map(c => c.id)).toEqual(['test_first']);
  });
  it('quests whose prerequisites are met are listed as available', () => {
    let p = refresh(D, emptyLandProgress()).state;
    p = { ...p, quests: { ...p.quests, test_first: 'claimed' } };
    const v = journalView(D, p);
    expect(v.available.map(a => a.id)).toContain('test_second');
  });
});

describe('opens notice', () => {
  it('train/board do not dead-end; shop is left to the shop UI', () => {
    expect(opensNotice(['train'])).toMatch(/training/);
    expect(opensNotice(['board'])).toMatch(/contracts/);
    expect(opensNotice(['shop'])).toBeNull();
    expect(opensNotice(undefined)).toBeNull();
  });
});
