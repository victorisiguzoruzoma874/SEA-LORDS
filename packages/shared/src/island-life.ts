// AHOY island life: how the day-night cycle and the weather (atmosphere.ts) shape what happens on the islands.
// Pure and deterministic functions of the shared AtmosphereState, so the server (market rates, mooring, spotting) and the
// client (lighting, sheltering animals, wind in the trees) always agree.

import type { AtmosphereState } from './atmosphere.js';
import type { IslandDef } from './islands.js';
import type { MerchantPost } from './settlements.js';

const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// ───────── Island weather ─────────

/** The weather as one island experiences it: each island bends the shared sky a little. */
export interface IslandWeather {
  /** 0..1 rain falling on this island. */
  rain: number;
  /** 0..1 wind on this island (sheltered bays feel less). */
  wind: number;
  /** Direction the wind blows toward (rad, (cos, sin) on world x/z). */
  windDirection: number;
  /** 0..1 ground mist lying over the island (thickest at dawn and dusk in still air). */
  mist: number;
  /** Height (m above sea) of a cloud cap hugging the peak, or 0 for none. */
  summitCloud: number;
  /** A short description, e.g. "heavy rain, gusty". */
  label: string;
}

export function islandWeather(def: IslandDef, a: AtmosphereState): IslandWeather {
  // Per-island character.
  let rainMult = 1, windMult = 1, mist = 0, summit = 0;
  switch (def.id) {
    case 'sleepers_isle': {
      // Still, eerie water: banks of mist at the edges of the day, thicker when the wind drops.
      const edge = 1 - Math.abs(a.daylight - 0.5) * 2; // 1 at the twilights, 0 at full day and deep night
      mist = clamp01((0.15 + 0.55 * edge) * (1 - a.windStrength) + 0.2 * a.cloudCover * (1 - a.rain));
      windMult = 0.7; break;
    }
    case 'rumour_rock': summit = a.cloudCover > 0.55 ? def.peak * (0.75 - 0.35 * a.cloudCover) : 0; windMult = 1.25; rainMult = 1.25; break;
    case 'crescent_bay': windMult = 0.6; break;
    case 'lone_palm': rainMult = 0.85; break;
    default: break;
  }
  const rain = clamp01(a.rain * rainMult);
  const wind = clamp01(a.windStrength * windMult);
  const mistFinal = clamp01(Math.max(mist, a.rain > 0.2 ? 0.25 * a.rain : 0));
  return { rain, wind, windDirection: a.windDirection, mist: mistFinal, summitCloud: summit, label: describeWeather(a, rain, wind) };
}

export function describeWeather(a: AtmosphereState, rain = a.rain, wind = a.windStrength): string {
  const sky = a.storm > 0.5 ? 'thunderstorm' : rain > 0.6 ? 'heavy rain' : rain > 0.15 ? 'rain' : a.cloudCover > 0.75 ? 'overcast' : a.cloudCover > 0.45 ? 'partly cloudy' : 'clear';
  const w = wind > 0.8 ? 'gale' : wind > 0.55 ? 'gusty' : wind > 0.35 ? 'breezy' : 'calm';
  return `${sky}, ${w}`;
}

/** A readable clock for the shared time of day ("14:30"). */
export function clockLabel(timeOfDay: number): string {
  const mins = Math.floor(((timeOfDay % 1) + 1) % 1 * 24 * 60);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

// ───────── Merchant's day ─────────

/** Hour of the day (0..24) of the shared clock. */
export const hourOf = (a: AtmosphereState): number => (((a.timeOfDay % 1) + 1) % 1) * 24;

export interface MerchantRoutine {
  /** False while the stand is shut (night, a storm): the merchant is not drawn. */
  present: boolean;
  x: number;
  z: number;
  yaw: number;
  /** Carries a lantern (after dark). */
  lamp: boolean;
}

/** Whether the merchant keeps the stand now: from mid-morning to dusk, never in a storm or heavy rain. */
export function merchantRoutine(m: MerchantPost, a: AtmosphereState): MerchantRoutine {
  const h = hourOf(a);
  const shut = a.storm > 0.35 || a.rain > 0.65 || h < 7 || h >= 19;
  return { present: !shut, x: m.x, z: m.z, yaw: m.yaw, lamp: a.daylight < 0.4 };
}

// ───────── Market ─────────

export interface MarketRates {
  /** Multiplier on what you pay when buying. */
  buy: number;
  /** Multiplier on what you receive when selling. */
  sell: number;
  /** Shown in the trade window. */
  label: string;
}

/** The market keeps day rates by day; after dark the night watch charges more and pays less; in a storm worse still. */
export function marketRates(a: AtmosphereState): MarketRates {
  if (a.storm > 0.5) return { buy: 1.35, sell: 0.7, label: 'Storm rates: the stallholders are packing up' };
  if (a.daylight < 0.25) return { buy: 1.25, sell: 0.8, label: 'Night rates: the watch keeps the stalls' };
  if (a.daylight < 0.6) return { buy: 1.1, sell: 0.9, label: 'Twilight rates' };
  return { buy: 1, sell: 1, label: 'Day rates' };
}

// ───────── Mooring weather ─────────

/** Why a ship cannot moor in this weather, or null if it can. */
export function mooringWeatherBlock(a: AtmosphereState): string | null {
  if (a.storm > 0.8 || a.windStrength > 0.88) return 'The swell is too heavy to moor: wait out the storm at sea';
  return null;
}
