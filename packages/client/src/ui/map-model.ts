// What the minimap and the world map (M) know about the islands, as plain data: every cave, boss, merchant, pier and
// point of interest in world metres, plus the terrain colour ramp. Pure (no DOM): unit-tested in map-model.test.ts.
import {
  ISLANDS, allCaves, allPois, islandLayout, pierOf, saltwickPit,
  ALTAR_CAVE_ID, EMPRESS_NAME, MOONFANG_CAVE_ID, MOONFANG_NAME, ECHO_HOLLOW_ID, KILLER_CROC_NAME, GORILLA_KING_NAME, SALTWICK_ISLAND_ID,
  type IslandDef, type PoiKind,
} from '@ahoy/shared';

/** The name the game uses for an island everywhere a player reads it (the minimap, the village sign, the bosses' homes): its settlement's name, e.g. Saltwick, not the definition's working name (Saltborn Cay). */
export function placeName(isl: IslandDef): string { return islandLayout(isl).settlements[0]?.name ?? isl.name; }

export type MarkerKind = 'boss' | 'cave' | 'merchant' | 'pier' | 'landing' | 'poi';

export interface MapMarker {
  id: string;
  kind: MarkerKind;
  /** The main label ("Fenrath, the Moonfang Warlord", "Tidewatch Hollow"). */
  name: string;
  /** Second line for the tooltip ("Boss lair: Moonfang's Den"). */
  sub?: string;
  islandId: string;
  x: number;
  z: number;
  /** Only for kind 'poi'. */
  poi?: PoiKind;
}

/** The boss of each lair: which cave (or, for Saltwick, the pit) it waits in. */
const BOSS_CAVES: readonly { cave: string; boss: string }[] = [
  { cave: ALTAR_CAVE_ID, boss: EMPRESS_NAME },
  { cave: MOONFANG_CAVE_ID, boss: MOONFANG_NAME },
  { cave: ECHO_HOLLOW_ID, boss: KILLER_CROC_NAME },
];

let memo: MapMarker[] | null = null;

/** Every marker on the map. Computed once (the layouts and caves are deterministic). */
export function mapMarkers(): MapMarker[] {
  if (memo) return memo;
  const out: MapMarker[] = [];
  const bossOf = new Map(BOSS_CAVES.map((b) => [b.cave, b.boss] as const));
  for (const c of allCaves()) {
    const boss = bossOf.get(c.id);
    if (boss) out.push({ id: `boss.${c.id}`, kind: 'boss', name: boss, sub: `Boss lair: ${c.name}`, islandId: c.islandId, x: c.x, z: c.z });
    else out.push({ id: `cave.${c.id}`, kind: 'cave', name: c.name, sub: 'Cave', islandId: c.islandId, x: c.x, z: c.z });
  }
  const pit = saltwickPit();
  out.push({ id: 'boss.saltwick_pit', kind: 'boss', name: GORILLA_KING_NAME, sub: 'Boss lair: the Mound pit', islandId: SALTWICK_ISLAND_ID, x: pit.x, z: pit.z });
  for (const isl of ISLANDS) {
    const st = islandLayout(isl).settlements[0];
    if (st) {
      out.push({ id: `landing.${isl.id}`, kind: 'landing', name: st.name, sub: 'Landing', islandId: isl.id, x: st.x, z: st.z });
      out.push({ id: `merchant.${isl.id}`, kind: 'merchant', name: 'Merchant', sub: st.name, islandId: isl.id, x: st.merchant.x, z: st.merchant.z });
    }
    const pier = pierOf(isl);
    if (pier) out.push({ id: `pier.${isl.id}`, kind: 'pier', name: `${placeName(isl)} pier`, sub: 'Moor here', islandId: isl.id, x: pier.x + Math.sin(pier.yaw) * pier.d * 0.5, z: pier.z + Math.cos(pier.yaw) * pier.d * 0.5 });
  }
  for (const p of allPois()) {
    if (p.kind === 'cave') continue; // caves are drawn from the cave list (with their real names)
    out.push({ id: `poi.${p.id}`, kind: 'poi', name: p.name, sub: p.kind, islandId: p.islandId, x: p.x, z: p.z, poi: p.kind });
  }
  memo = out;
  return out;
}

// ───────── Terrain tiles ─────────

/** World metres per terrain pixel. */
export const TILE_M = 2;
/** The tile reaches this many shorelines from the island centre (beach, reef and shelf included). */
const TILE_REACH = 1.45;

export interface TileRect { x0: number; z0: number; /** Side in world metres. */ size: number; /** Side in pixels. */ px: number }
export function tileRect(isl: IslandDef): TileRect {
  const size = Math.ceil((isl.radius * TILE_REACH * 2) / TILE_M) * TILE_M;
  return { x0: isl.x - size / 2, z0: isl.z - size / 2, size, px: size / TILE_M };
}

/** Contour interval (m). */
export const CONTOUR_M = 6;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * Math.max(0, Math.min(1, t));
type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const STOPS: readonly { h: number; c: RGB }[] = [
  { h: 0.0, c: [226, 208, 150] },   // wet sand
  { h: 1.8, c: [219, 200, 140] },   // beach
  { h: 4, c: [146, 178, 92] },      // meadow
  { h: 14, c: [96, 152, 70] },      // forest green
  { h: 26, c: [120, 128, 76] },     // upland scrub
  { h: 40, c: [150, 130, 96] },     // rock
  { h: 60, c: [176, 166, 150] },    // high rock
  { h: 90, c: [236, 232, 222] },    // summit
];

/** Colour of ground `h` metres above the sea (>0) as r,g,b 0-255. */
export function landColor(h: number): RGB {
  if (h <= STOPS[0]!.h) return [...STOPS[0]!.c];
  for (let i = 1; i < STOPS.length; i++) {
    const a = STOPS[i - 1]!, b = STOPS[i]!;
    if (h <= b.h) return mix(a.c, b.c, (h - a.h) / (b.h - a.h));
  }
  return [...STOPS[STOPS.length - 1]!.c];
}

/** Sea over a shelf: colour and opacity for a seabed `depth` metres down (the open sea beyond fades to nothing, so the map's own sea shows). */
export function shallowColor(depth: number): { c: RGB; a: number } {
  const t = Math.max(0, Math.min(1, depth / 14));
  return { c: mix([92, 205, 196], [40, 120, 150], t), a: 0.9 * (1 - t) * (1 - t) };
}

/** Marker colours, shared by both maps and their legends. */
export const MARK_COLOR = { boss: '#ff5a4a', cave: '#2a1d14', caveRing: '#f4e3b8', merchant: '#f2c94c', pier: '#dfe9f2', landing: '#e9a24a' } as const;
