import { describe, expect, it } from 'vitest';
import { CASTAWAY_NPCS, InteractRegistry, emptyLandProgress, saltbornLayout, allCaveContainers, type QuestC2S } from '@ahoy/shared';
import { QuestWorld } from './quest-world';

const L = saltbornLayout();
describe('QuestWorld interactables', () => {
  it('registers castaways, containers and gatherables; one winner by priority', () => {
    const sent: QuestC2S[] = [];
    const w = new QuestWorld(m => sent.push(m));
    const reg = new InteractRegistry();
    w.register(reg);
    expect(reg.size).toBe(CASTAWAY_NPCS.length + L.containers.length + allCaveContainers().length /* island caves */ + L.gatherables.length);
    const c = L.containers.find(x => x.id === 'cont_wreck_barrel')!;
    const hit = reg.interact({ x: c.x, z: c.z });
    expect(hit?.id).toBe('cont_wreck_barrel');
    expect(sent).toEqual([{ t: 'search_container', id: 'cont_wreck_barrel' }]);
  });
  it('searched containers and hidden caches do not offer a prompt', () => {
    const w = new QuestWorld(() => {});
    const reg = new InteractRegistry();
    w.register(reg);
    const hidden = L.containers.find(c => c.hiddenUntil)!;
    expect(reg.resolve({ x: hidden.x, z: hidden.z })?.id).not.toBe(hidden.id);
    w.onMessage({ t: 'land_world', flags: [hidden.hiddenUntil!], cleared: [] });          // someone else's progress: still hidden
    expect(reg.resolve({ x: hidden.x, z: hidden.z })?.id).not.toBe(hidden.id);
    w.onMessage({ t: 'quest_state', progress: { ...emptyLandProgress(), flags: [hidden.hiddenUntil!] }, effects: [] });
    expect(reg.resolve({ x: hidden.x, z: hidden.z })?.id).toBe(hidden.id);
    w.onMessage({ t: 'quest_state', progress: { ...emptyLandProgress(), claimedRewards: [`container:${hidden.id}`] }, effects: [] });
    expect(reg.resolve({ x: hidden.x, z: hidden.z })?.id).not.toBe(hidden.id);
  });
  it('dispose unregisters everything', () => {
    const w = new QuestWorld(() => {});
    const reg = new InteractRegistry();
    const off = w.register(reg); off();
    expect(reg.size).toBe(0);
  });
});
