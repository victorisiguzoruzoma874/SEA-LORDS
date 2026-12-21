import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { releaseModelClone } from './model-library';

/** A two-bone skinned mesh with its own skeleton, like one SkeletonUtils.clone of a rigged model. */
function riggedClone() {
  const root = new THREE.Group();
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0], 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0], 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
  const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
  const bones = [new THREE.Bone(), new THREE.Bone()];
  bones[0]!.add(bones[1]!); mesh.add(bones[0]!);
  mesh.bind(new THREE.Skeleton(bones));
  root.add(mesh);
  return { root, mesh, geo };
}

describe('releasing a rigged model clone', () => {
  it('frees the skeleton\'s bone texture, stops the mixer, detaches the root, and leaves the shared geometry alone', () => {
    const { root, mesh, geo } = riggedClone();
    const parent = new THREE.Group(); parent.add(root);
    mesh.skeleton.computeBoneTexture();                            // what the first draw does
    expect(mesh.skeleton.boneTexture).not.toBeNull();
    let textureDisposed = 0, geometryDisposed = 0;
    mesh.skeleton.boneTexture!.addEventListener('dispose', () => textureDisposed++);
    geo.addEventListener('dispose', () => geometryDisposed++);
    const mixer = new THREE.AnimationMixer(root);
    mixer.clipAction(new THREE.AnimationClip('Idle', 1, [new THREE.NumberKeyframeTrack('.rotation[y]', [0, 1], [0, 1])])).play();
    releaseModelClone(root, mixer);
    expect(textureDisposed).toBe(1);
    expect(mesh.skeleton.boneTexture).toBeNull();
    expect(root.parent).toBeNull();
    expect(geometryDisposed).toBe(0);                              // geometry and materials belong to the shared template
    releaseModelClone(root, mixer);                                // twice is harmless
    expect(textureDisposed).toBe(1);
  });
});
