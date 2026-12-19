// Faction harbors (from store.harbors, falling back to balance defaults) and the lobby's moored ship.
import { FIXED_QUALITY } from './quality';
import * as THREE from 'three';
import {
  FACTION_IDS, HARBOR_POSITIONS, HARBOR_RADIUS, SHIP_CLASSES, SHIP_CLASS_ORDER, defaultLook, npcLook,
  type FactionId, type HarborPublic, type ShipClassId,
} from '@ahoy/shared';
import type { Store } from '../state/store';
import type { Pose } from './characters';
import { DeckCrew, type CrewSpec } from './crew';
import { HarborVisual } from './props';
import { ShipVisual } from './ships';

function defaultHarbors(): HarborPublic[] {
  return FACTION_IDS.map((f) => ({ faction: f, x: HARBOR_POSITIONS[f].x, z: HARBOR_POSITIONS[f].z, radius: HARBOR_RADIUS }));
}

export class HarborLayer {
  private visuals = new Map<FactionId, HarborVisual>();
  private sig = '';

  constructor(private scene: THREE.Scene) {}

  sync(store: Store): void {
    const list = store.harbors.length ? store.harbors : defaultHarbors();
    const sig = list.map((h) => `${h.faction}:${h.x}:${h.z}:${h.radius}`).join('|');
    if (sig === this.sig) return;
    this.sig = sig;
    for (const v of this.visuals.values()) v.root.removeFromParent();
    this.visuals.clear();
    for (const h of list) {
      const v = new HarborVisual(h.faction, h.x, h.z, h.radius);
      this.scene.add(v.root);
      this.visuals.set(h.faction, v);
    }
  }

  get(f: FactionId): HarborVisual | undefined { return this.visuals.get(f); }

  animate(t: number): void {
    for (const v of this.visuals.values()) v.animate(t);
  }
}

/** Lobby showcase (K4): the captain waves, then idles; the wave repeats every WAVE_CYCLE s and on every look change. */
const WAVE_SEC = 2.8;
const WAVE_CYCLE = 14;
/** The camera views the moored ship from its starboard bow quarter (the pier lies to port). */
const VIEW_YAW = -0.6;

/** The ship shown moored in the lobby: the player's best owned class at their faction's dock, with your captain aboard. */
export class LobbyShip {
  private vis: ShipVisual | null = null;
  private key = '';
  private crew: DeckCrew | null = null;
  private look = -1;
  private waveAt = 0;
  private tmp = new THREE.Vector3();
  /** Focus point for the orbit camera; `subject` = the captain's chest (world), framed by the lobby camera. */
  readonly focus: { x: number; z: number; length: number; yaw: number | undefined; subject: THREE.Vector3 | null } = { x: 0, z: 0, length: 10, yaw: undefined, subject: null };

  constructor(private scene: THREE.Scene) {}

  update(store: Store, harbors: HarborLayer, t: number, dt: number): void {
    const p = store.profile;
    const faction = p?.faction ?? null;
    let cls: ShipClassId = 'light_skiff';
    for (const c of SHIP_CLASS_ORDER) if (p?.ownedShips.includes(c)) cls = c;
    cls = store.previewShipClass ?? cls;
    const key = `${cls}|${faction ?? '-'}|${store.selectedShipDesign}`;
    if (key !== this.key) {
      this.key = key;
      this.crew?.dispose();
      this.vis?.dispose();
      this.vis = ShipVisual.forClass(cls, faction ? { kind: 'faction', faction } : { kind: 'neutral' }, store.selectedShipDesign);
      this.vis.setSail(1, true);
      this.scene.add(this.vis.root);
      this.crew = new DeckCrew(this.vis, 3);
    }
    const vis = this.vis!;
    const moor = faction ? harbors.get(faction)?.mooringFor(SHIP_CLASSES[cls].beam) : undefined;
    const x = moor?.x ?? 0, z = moor?.z ?? 0, heading = moor?.heading ?? 0.4;
    vis.root.visible = true;
    vis.root.position.set(x, 0, z);
    vis.root.rotation.y = heading;
    vis.animate(t, dt, 0, 0, 0);
    this.focus.x = x; this.focus.z = z; this.focus.length = vis.length;
    // Moored heading points from the island toward the harbor. View from the starboard bow quarter: open water behind
    // the camera, the pier on the far side, the lighthouse island in the background, the captain facing us.
    this.focus.yaw = heading + VIEW_YAW;

    // Showcase crew: your captain (live wardrobe preview) + two NPC sailors at the helm and the rail.
    const look = store.previewLook ?? p?.look ?? defaultLook(store.playerId ?? 'guest');
    if (look !== this.look) { this.look = look; this.waveAt = t; }
    const since = t - this.waveAt;
    const pose: Pose = since % WAVE_CYCLE < WAVE_SEC ? 'wave' : 'idle';
    const owner = faction ?? 'npc';
    const specs: CrewSpec[] = [
      { id: 'lobby:captain', look, role: 'captain', owner, station: 'showcase', pose, priority: 0 },
      // Your ship's NPC sailors are Void Pirates here too, as at sea (crew.ts shipCrewSpecs).
      { id: 'lobby:npc0', look: npcLook('lobby:npc0', 'npc_sailor'), role: 'npc_sailor', owner, station: 'helm', priority: 1, pirate: true },
      { id: 'lobby:npc1', look: npcLook('lobby:npc1', 'npc_sailor'), role: 'npc_sailor', owner, station: 'fishing', priority: 2, pirate: true },
    ];
    const crew = this.crew!;
    crew.setSpecs(specs, true);
    crew.update({ t, dt, fade: 1, shown: 3, quality: FIXED_QUALITY });
    const sp = vis.layout.showcase;
    vis.root.updateMatrixWorld();
    this.focus.subject = store.previewShipClass && store.previewLook === null ? null : vis.root.localToWorld(this.tmp.set(sp.x, sp.y + 1.3, sp.z));
  }

  hide(): void { if (this.vis) this.vis.root.visible = false; }
}
