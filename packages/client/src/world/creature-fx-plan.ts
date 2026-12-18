// Pure planning (no THREE, no DOM, no audio) of each enemy kind's combat voice and body feedback, from the attacks the game already has
// (shared/src/combat/enemies.ts): what it sounds like as it winds up and as it strikes, what its blow counts as when it lands on the player
// (a bite, a claw, a grab, a ghost's touch, a blunt blow, a blade), how big it is, and whether it leaves the ground (a pounce, a leap, a charge)
// so dust bursts where it launches and lands. Nothing here changes an attack; creature-fx.ts plays it.
import type { HurtSource } from './combat-feel';
import type { Surface } from './combat-audio';

export type Voice = 'growl' | 'roar' | 'wail' | 'hiss' | null;
export type StrikeSound = 'bite' | 'claw' | 'grab' | 'swish' | 'axe' | 'whoosh' | 'thud' | 'ghost';
export interface CreatureFx {
  /** Sound as the wind-up starts. */
  voice: Voice;
  /** Sound as the blow goes out (the end of the wind-up). */
  strike: StrikeSound;
  /** What the blow is when it lands on the player. */
  hurt: HurtSource;
  /** 0.2 (a snake) .. 1.4 (the Killer Croc): pitch, dust and shake scale. */
  size: number;
  /** Leaves the ground at the end of the wind-up (pounce, leap, charge): launch dust and a whoosh; the landing at the end of the active window. */
  airborne: boolean;
  /** The landing / blow hits the ground hard: dust ring, thud and a local camera shake. */
  heavyLand: boolean;
  /** Wisps instead of dust (the wraith). */
  ghostly: boolean;
}

/** What a body is made of when the player's blow lands on it (impact sound and spark colour). */
export function surfaceOf(archetype: string): Surface {
  if (archetype === 'wraith') return 'ethereal';
  if (archetype === 'sentinel' || archetype === 'ship_captain' || archetype === 'elite' || archetype === 'boarder_brute') return 'armor';
  if (archetype === 'croc' || archetype === 'croc_brute') return 'stone';   // armoured hide: a dull crack, not a wet thud
  return 'flesh';
}

/** Creature size (sound pitch, dust and shake), 1 = a gorilla. */
const SIZE: Record<string, number> = {
  snake: 0.2, boar: 0.45, beast: 0.5, chimp: 0.55, gorilla: 1, silverback: 1.25, wolf_lesser: 0.4, wolf: 0.6, wolf_boss: 1, tiger: 0.9,
  croc: 0.8, croc_brute: 1.4, wraith: 0.6,
};

/** The feedback of one attack of one enemy kind. Unknown pairs fall back to a fighter with a blade. */
export function creatureFx(archetype: string, attackId: string, kind: 'melee' | 'charge' | 'pounce' = 'melee'): CreatureFx {
  const size = SIZE[archetype] ?? 0.6, airborne = kind === 'pounce' || kind === 'charge';
  const base: CreatureFx = { voice: null, strike: 'swish', hurt: 'blade', size, airborne, heavyLand: false, ghostly: false };
  switch (archetype) {
    case 'wolf_lesser': case 'wolf': case 'wolf_boss': case 'tiger': case 'beast':
      return attackId === 'bite'
        ? { ...base, voice: 'growl', strike: 'bite', hurt: 'bite' }
        : { ...base, voice: archetype === 'tiger' || archetype === 'wolf_boss' ? 'roar' : 'growl', strike: 'claw', hurt: 'claw', airborne: true, heavyLand: archetype === 'tiger' || archetype === 'wolf_boss' };
    case 'croc':
      return attackId === 'bite' ? { ...base, voice: 'hiss', strike: 'bite', hurt: 'bite' } : { ...base, voice: 'hiss', strike: 'bite', hurt: 'bite', airborne: false, heavyLand: true };   // the death roll thrashes in place
    case 'croc_brute':
      return { ...base, voice: attackId === 'overhead_slam' ? 'roar' : 'growl', strike: attackId === 'overhead_slam' ? 'thud' : 'whoosh', hurt: 'boss', heavyLand: attackId === 'overhead_slam' };
    case 'chimp': case 'gorilla': case 'silverback':
      if (attackId === 'grab') return { ...base, voice: archetype === 'chimp' ? 'hiss' : 'growl', strike: 'grab', hurt: 'grab' };
      if (attackId === 'pound') return { ...base, voice: 'roar', strike: 'thud', hurt: 'blunt', heavyLand: true };
      return { ...base, voice: archetype === 'chimp' ? 'hiss' : 'roar', strike: 'whoosh', hurt: 'blunt', airborne: true, heavyLand: archetype !== 'chimp' };
    case 'wraith':
      return { ...base, voice: 'wail', strike: 'ghost', hurt: 'ghost', ghostly: true };
    case 'snake':
      return { ...base, voice: 'hiss', strike: 'bite', hurt: 'bite' };
    case 'boar':
      return { ...base, voice: 'growl', strike: 'whoosh', hurt: 'blunt', airborne: true };
    case 'boarder_brute': case 'brute':
      return { ...base, strike: 'axe', hurt: 'blunt', heavyLand: attackId === 'overhead' };
    case 'ship_captain':
      return { ...base, strike: 'axe', hurt: 'blade', size: 1.1, heavyLand: attackId === 'cleave' || attackId === 'leap', airborne: attackId === 'leap' };
    case 'sentinel':
      return { ...base, strike: 'thud', hurt: 'blunt' };
    default:
      return base;
  }
}

/** Distance falloff (0..1) of a creature's sound for a listener `d` metres away: full within 6 m, silent past 45 m. */
export function earshot(d: number, size = 1): number {
  const near = 6 * Math.max(0.5, size), far = 45 * Math.max(0.6, size);
  if (d <= near) return 1;
  if (d >= far) return 0;
  const t = 1 - (d - near) / (far - near);
  return t * t;
}

/** The flavour of a boss's power: matched to each boss's own look (boss-fx-plan.ts palettes) so a boss never sounds like another. */
export type BossVoice = { charge: import('./combat-audio').MagicKind; blast: import('./combat-audio').MagicKind; roar: number; strike: StrikeSound | null; grab: boolean };
export function bossVoice(bossId: string, attack: string): BossVoice {
  const id = bossId.toLowerCase();
  if (id.includes('killer_croc')) {   // Gorgath: a beast of the mire, acid and quakes
    if (attack === 'acid_spit') return { charge: 'acid', blast: 'acid', roar: 0, strike: null, grab: false };
    if (attack.startsWith('frenzy')) return { charge: 'rage', blast: 'rage', roar: 1.3, strike: 'thud', grab: false };
    return { charge: 'earth', blast: 'earth', roar: attack === 'earthshaker' ? 1.5 : 0, strike: attack === 'sweeping_haymaker' ? 'whoosh' : 'thud', grab: false };
  }
  if (id.includes('gorilla')) {   // Gorrak the Mound King: stone and brute force
    if (attack === 'seize') return { charge: 'earth', blast: 'earth', roar: 1.4, strike: 'grab', grab: true };
    if (attack === 'rampage') return { charge: 'rage', blast: 'earth', roar: 1.8, strike: 'thud', grab: false };
    return { charge: 'earth', blast: 'earth', roar: attack === 'ground_pound' ? 1.2 : 0, strike: attack === 'swipe' ? 'whoosh' : 'thud', grab: false };
  }
  if (id.includes('moonfang')) {   // Fenrath the werewolf: claws and moonlight
    if (attack.includes('claw') || attack === 'rending_rake' || attack === 'whirlwind') return { charge: 'moon', blast: 'moon', roar: 0, strike: 'claw', grab: false };
    if (attack === 'howl_barrage' || attack === 'pack_ring') return { charge: 'moon', blast: 'moon', roar: 1.4, strike: null, grab: false };
    return { charge: 'moon', blast: 'moon', roar: attack === 'moon_leap' ? 1 : 0, strike: attack.includes('maul') ? 'thud' : null, grab: false };
  }
  if (id.includes('empress')) return { charge: 'lunar', blast: 'lunar', roar: 0, strike: attack === 'staff_slam' ? 'thud' : null, grab: false };   // the Moonbound Oracle: radiant light
  // Captain Harrow Gale, the drowned captain: ghost fire and the tide
  return { charge: 'ghost', blast: 'ghost', roar: 0, strike: attack === 'cleave' ? 'axe' : attack === 'slam' ? 'thud' : null, grab: false };
}
