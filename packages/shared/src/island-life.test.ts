import { describe, expect, it } from 'vitest';
import {
  ANIMALS, ANIMAL_IDS, ISLANDS, animalAt, animalMood, animalsNear, atmosphereAt, clockLabel, groundY, islandHomes, islandWeather,
  landAt, landingOf, marketRates, merchantRoutine, mooringWeatherBlock, pushOutOfStructures, composeAtmosphere, severityOf, type AtmosphereState,
} from './index.js';

const MS = 1_800_000_000_000;
const sky = (tod: number, w: 'clear' | 'overcast' | 'rain' | 'storm'): AtmosphereState => composeAtmosphere(tod, severityOf(w), MS);
const NOON = 0.5, MIDNIGHT = 0, DUSK = 0.81;

describe('island weather', () => {
  it('lets Sleeper\'s Isle fill with mist at the twilights in still air, and Rumour Rock wear a cloud cap', () => {
    const sleepers = ISLANDS.find(i => i.id === 'sleepers_isle')!, rock = ISLANDS.find(i => i.id === 'rumour_rock')!;
    expect(islandWeather(sleepers, sky(DUSK, 'clear')).mist).toBeGreaterThan(islandWeather(sleepers, sky(NOON, 'clear')).mist);
    expect(islandWeather(rock, sky(NOON, 'overcast')).summitCloud).toBeGreaterThan(0);
    expect(islandWeather(rock, sky(NOON, 'clear')).summitCloud).toBe(0);
  });
  it('gives sheltered bays less wind and exposed rocks more rain', () => {
    const bay = ISLANDS.find(i => i.id === 'crescent_bay')!, rock = ISLANDS.find(i => i.id === 'rumour_rock')!, cay = ISLANDS[0];
    const a = sky(NOON, 'rain');
    expect(islandWeather(bay, a).wind).toBeLessThan(islandWeather(cay, a).wind);
    expect(islandWeather(rock, a).rain).toBeGreaterThanOrEqual(islandWeather(cay, a).rain);
  });
  it('describes the weather and formats the clock', () => {
    expect(islandWeather(ISLANDS[0], sky(NOON, 'storm')).label).toMatch(/thunderstorm/);
    expect(islandWeather(ISLANDS[0], sky(NOON, 'clear')).label).toMatch(/clear/);
    expect(clockLabel(0.5)).toBe('12:00');
    expect(clockLabel(0)).toBe('00:00');
    expect(clockLabel(0.75)).toBe('18:00');
  });
});

describe('the merchant through the day', () => {
  it('keeps the stand by day, and shuts it at night and in a storm', () => {
    for (const i of ISLANDS) {
      const m = landingOf(i.id)!.merchant;
      expect(merchantRoutine(m, sky(NOON, 'clear')).present).toBe(true);
      expect(merchantRoutine(m, sky(MIDNIGHT, 'clear')).present).toBe(false);
      expect(merchantRoutine(m, sky(NOON, 'storm')).present).toBe(false);
      expect(merchantRoutine(m, sky(NOON, 'clear')).lamp).toBe(false);
      expect(merchantRoutine(m, sky(MIDNIGHT, 'clear')).lamp).toBe(true);
    }
  });
});

describe('market and mooring weather', () => {
  it('charges more and pays less after dark and in storms', () => {
    const day = marketRates(sky(NOON, 'clear')), dusk = marketRates(sky(DUSK, 'clear')), night = marketRates(sky(MIDNIGHT, 'clear')), storm = marketRates(sky(NOON, 'storm'));
    expect(day).toMatchObject({ buy: 1, sell: 1 });
    expect(dusk.buy).toBeGreaterThan(day.buy); expect(dusk.buy).toBeLessThan(night.buy);
    expect(night.sell).toBeLessThan(day.sell);
    expect(storm.buy).toBeGreaterThan(night.buy); expect(storm.sell).toBeLessThan(night.sell);
    expect(storm.label.length).toBeGreaterThan(5);
  });
  it('blocks mooring only in heavy weather', () => {
    expect(mooringWeatherBlock(sky(NOON, 'clear'))).toBeNull();
    expect(mooringWeatherBlock(sky(NOON, 'rain'))).toBeNull();
    expect(mooringWeatherBlock(sky(NOON, 'storm'))).toMatch(/swell/i);
  });
});

describe('animals through the day and the weather', () => {
  it('has the wolf hunt at night and lie up by day, and Varkhen never sleep', () => {
    expect(animalMood('wolf', sky(NOON, 'clear')).awake).toBe(false);
    expect(animalMood('wolf', sky(MIDNIGHT, 'clear')).awake).toBe(true);
    expect(animalMood('wolf', sky(NOON, 'rain')).shelter).toBe(true);
    expect(animalMood('wolf', sky(NOON, 'clear')).shelter).toBe(false);
    expect(animalMood('oathbreaker', sky(MIDNIGHT, 'clear')).awake).toBe(true);
  });
  it('sleeping and sheltering animals stand still on clear ground', () => {
    for (const i of ISLANDS) for (const h of islandHomes(i)) {
      for (const a of [sky(MIDNIGHT, 'clear'), sky(NOON, 'storm'), sky(DUSK, 'rain')]) {
        const x = animalAt(h, 123.4, a), y = animalAt(h, 987.6, a);
        if (x.hidden) continue;
        if (x.asleep || x.sheltering) {
          expect(x.state).toBe('idle');
          expect([x.x, x.z]).toEqual([y.x, y.z]);
          { expect(landAt(x.x, x.z)?.id, `${h.id}`).toBe(i.id); expect(pushOutOfStructures(x.x, x.z, 0.3).blocked, h.id).toBe(false); expect(x.y).toBeCloseTo(groundY(x.x, x.z), 5); }
        }
      }
    }
    const den = islandHomes(ISLANDS[0]).find(x => x.species === 'wolf')!;
    const night = animalsNear(den.x, den.z, 10, 200, sky(MIDNIGHT, 'clear'));
    expect(night.length).toBeGreaterThan(0);
  });
  it('is unchanged when no atmosphere is given', () => {
    const h = islandHomes(ISLANDS[0])[0];
    expect(animalAt(h, 50)).toEqual(animalAt(h, 50, undefined));
    expect(ANIMAL_IDS.length).toBe(2);
    expect(atmosphereAt(MS).time).toBe(MS);
  });
});
