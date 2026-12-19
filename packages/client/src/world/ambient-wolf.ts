// The ambient wolves of every island (shared fauna.ts 'wolf') drawn with the same body as the Turtle Cove pack: wolf.glb on the tiger's clips,
// played by ClipCanineRig. This adapter gives that rig the small FolkFigure surface animals.ts drives (setAct / update), so a wolf lying up
// by day, walking or alert looks exactly like a pack wolf. The file is fetched once per page; until it has loaded (or if it fails) the
// code-built stand-in is drawn.
import { ClipCanineRig, WOLF_CLIP_SPEC } from './canine-rig';
import { loadWolfAsset, type WolfAsset } from './wolves';
import type { FolkAct, FolkFigure } from './folk';
import type { WorldModelId } from './model-library';

let asset: WolfAsset | null = null;
/** Fetch wolf.glb (once per page; never rejects). Resolves when the figures can be made. */
export function loadAmbientWolf(): Promise<void> { return loadWolfAsset().then(a => { asset = a; }); }
export const ambientWolfReady = (): boolean => asset !== null;

/** A wolf figure, or null while wolf.glb has not loaded. Feet at y = 0, facing +Z, like every FolkFigure. */
export function createWolfFigure(seed = 0): FolkFigure | null {
  if (!asset) return null;
  const rig = new ClipCanineRig(asset.scene, asset.clips, WOLF_CLIP_SPEC, false, Math.floor(seed * 1e6), 0.9 + 0.2 * seed);
  let act: FolkAct = 'idle', speedK = 1;
  return {
    modelId: 'wolf' as WorldModelId,
    root: rig.root,
    height: 0.8,
    rigged: true,
    clips: [],
    setAct(next) { act = next; },
    playClip() {},
    clipInfo: () => null,
    clipFinished: () => false,
    setSpeed(k) { speedK = k; },
    update(dt) {
      rig.apply({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: act === 'walk' || act === 'run' ? WOLF_CLIP_SPEC.natural.walk * speedK : 0, howl: false }, dt);
    },
    dispose() { rig.dispose(); },
  };
}
