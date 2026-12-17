// @vitest-environment node
// @ts-ignore
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { describe, expect, it } from 'vitest';
import { CULL_MARGIN, ClipCanineRig } from './canine-rig';
import { WOLF_SPECS } from './wolves';

const FILE = new URL('../../public/models/animals/wolf-timber.glb', import.meta.url);
/** The GLB with its images and texture references removed (the node test environment has no image decoder); geometry, skin and clips are untouched. */
function withoutTextures(src: Uint8Array): ArrayBuffer {
  const dv = new DataView(src.buffer, src.byteOffset, src.byteLength), jlen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(src.subarray(20, 20 + jlen)));
  const strip = (o: unknown): void => { if (!o || typeof o !== 'object') return; for (const k of Object.keys(o as object)) { if (/Texture$/.test(k)) delete (o as Record<string, unknown>)[k]; else strip((o as Record<string, unknown>)[k]); } };
  for (const m of json.materials ?? []) strip(m);
  delete json.textures; delete json.images; delete json.samplers; delete json.extensionsRequired;
  let js = new TextEncoder().encode(JSON.stringify(json)); const pad = (4 - js.length % 4) % 4;
  if (pad) { const p2 = new Uint8Array(js.length + pad).fill(0x20); p2.set(js); js = p2; }
  const rest = src.subarray(20 + jlen);                                    // the BIN chunk, as it was
  const out = new Uint8Array(20 + js.length + rest.length), o = new DataView(out.buffer);
  o.setUint32(0, 0x46546C67, true); o.setUint32(4, 2, true); o.setUint32(8, out.length, true); o.setUint32(12, js.length, true); o.setUint32(16, 0x4E4F534A, true);
  out.set(js, 20); out.set(rest, 20 + js.length);
  return out.buffer;
}
async function load(): Promise<{ scene: THREE.Object3D; clips: THREE.AnimationClip[] }> {
  const ab = withoutTextures(readFileSync(FILE));
  const g = await new Promise<{ scene: THREE.Object3D; animations: THREE.AnimationClip[] }>((res, rej) => (() => { const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder); return l; })().parse(ab, '', res as never, rej));
  return { scene: g.scene, clips: g.animations };
}

describe('a wolf is frustum-culled by a fixed sphere that always contains the animated body', () => {
  it('every clip, sampled through its whole length, stays inside the culling sphere', async () => {
    const a = await load();
    const rig = new ClipCanineRig(a.scene, a.clips, WOLF_SPECS.timber, false, 1, 1);
    const skinned: THREE.SkinnedMesh[] = []; rig.root.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh); });
    expect(skinned.length).toBeGreaterThan(0);
    for (const m of skinned) { expect(m.frustumCulled).toBe(true); expect(m.boundingSphere).toBeTruthy(); }
    let worst = 0, checked = 0;
    for (const clip of a.clips) {
      const mixer = new THREE.AnimationMixer(rig.root); const act = mixer.clipAction(clip); act.play();
      for (let i = 0; i <= 12; i++) {
        mixer.setTime(clip.duration * i / 12); rig.root.updateMatrixWorld(true);
        for (const m of skinned) {
          m.skeleton.update(); const fixed = m.boundingSphere!;
          const v = new THREE.Vector3(); const pos = m.geometry.attributes.position; const step = Math.max(1, Math.floor(pos.count / 400));
          for (let k = 0; k < pos.count; k += step) {
            m.getVertexPosition(k, v);
            worst = Math.max(worst, v.distanceTo(fixed.center) / fixed.radius); checked++;
          }
        }
      }
      mixer.stopAllAction();
    }
    expect(checked).toBeGreaterThan(1000);
    expect(worst, `farthest animated vertex = ${(worst * 100).toFixed(0)}% of the culling radius (margin ${CULL_MARGIN})`).toBeLessThan(1);
  });
});
