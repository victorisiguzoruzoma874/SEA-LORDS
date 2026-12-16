// The look of each cave's light (pure data, no three.js). Every cave is bright enough to read the way in and fight in (the standard Fenrath's den set), but
// each has its own colour of air: the ambient tint, the fog and the void beyond it, how far you can see, how strongly the sky reflects in the rock, and the
// colour its lanterns burn. Keyed by the cave's key (the part of the id after the island), with a deterministic fallback for any cave added later.

export interface CaveMood {
  /** Ambient light colour and strength (the fill that lets you read the walls). */
  ambient: number; ambientIntensity: number;
  /** Fog colour and range (m): near = where it starts, far = where the rock is lost. */
  fog: number; fogNear: number; fogFar: number;
  /** The void behind the fog. */
  background: number;
  /** Sky reflection in the rock (0..1). */
  env: number;
  /** Lantern / torch flame colour. */
  lantern: number;
}

const M = (ambient: number, fog: number, background: number, lantern: number, fogNear = 16, fogFar = 140, env = 0.5, ambientIntensity = 2.3): CaveMood =>
  ({ ambient, ambientIntensity, fog, fogNear, fogFar, background, env, lantern });

export const CAVE_MOODS: Readonly<Record<string, CaveMood>> = {
  dune_cave: M(0xc9aa84, 0x3a2c1e, 0x1c150e, 0xffb060),                        // Tidewatch Hollow: warm sandstone
  smugglers_grotto: M(0x84b6c4, 0x1c3038, 0x0e1a1e, 0xffc070, 15, 130),        // sea-teal, damp
  echo_hollow: M(0x9cbccb, 0x2a4048, 0x10181c, 0xffb870, 11, 105, 0.6, 2.2),   // the waterfall's cool mist: you see less far
  drowned_vault: M(0x78aaa0, 0x16302c, 0x0b1614, 0xd2ff9a, 13, 115, 0.4),      // drowned green, a sickly flame
  coral_hollow: M(0xcaa0a6, 0x3a2430, 0x180e12, 0xff9a80, 17, 145),            // coral pink
  whisper_cave: M(0xa898ca, 0x2a2440, 0x120f1c, 0xd6b0ff, 12, 112, 0.45),      // violet, the voices
  goat_den: M(0xb6a886, 0x30281c, 0x16120c, 0xffa84a, 18, 150, 0.55),          // dry ochre, open
  altar_cave: M(0xbcb0da, 0x2c2840, 0x100e1a, 0xffd890, 14, 125, 0.45, 2.4),   // the Hollow Altar: pale violet and gold
  turtle_grotto: M(0x8cc2a0, 0x1c3426, 0x0c1610, 0xffc060, 16, 138),           // mossy green
  pearl_cave: M(0xc8c8da, 0x34343e, 0x14141a, 0xfff0d0, 18, 150, 0.55),        // pearly white-lilac
  moonfang_den: M(0x9aa6c4, 0x262a38, 0x14161e, 0xffa24a, 16, 150, 0.55),      // Fenrath's den: the original grey-blue
};

const hue = (n: number): number => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };
/** The mood of a cave id ('island.key'). Unknown caves get a deterministic tint of the standard bright grey-blue. */
export function caveMood(caveId: string): CaveMood {
  const key = caveId.slice(caveId.indexOf('.') + 1), known = CAVE_MOODS[key];
  if (known) return known;
  let h = 0; for (let i = 0; i < caveId.length; i++) h = (h * 31 + caveId.charCodeAt(i)) | 0;
  const r = 0x90 + Math.floor(hue(h) * 0x30), g = 0x90 + Math.floor(hue(h + 1) * 0x30), b = 0x90 + Math.floor(hue(h + 2) * 0x30);
  return M((r << 16) | (g << 8) | b, 0x24282c, 0x101214, 0xffa860);
}
export const luma = (hex: number): number => (0.2126 * ((hex >> 16) & 255) + 0.7152 * ((hex >> 8) & 255) + 0.0722 * (hex & 255)) / 255;
