// glTF/GLB animations for the offline bakers (Node only, no DOM): same small interface as FbxClip (fbx-clip.mjs):
//   nodes[i].name, parent[i], duration, find(regex) -> bone index, rest (T/A-pose world matrices), world(t) -> column-major 4x4 per bone.
// A GLB may hold meshes with embedded textures; the baker only reads the skeleton and the clip, and there is no DOM here to decode images: skip them.
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

THREE.TextureLoader.prototype.load = function () { return new THREE.Texture(); };

export class GlbClip {
  /** GLTFLoader.parse is asynchronous: load first, then use the clip synchronously like an FbxClip. */
  static load(file) {
    const b = fs.readFileSync(file);
    return new Promise((resolve, reject) => new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), '', (g) => resolve(new GlbClip(file, g)), (e) => reject(new Error(`${file}: ${e?.message ?? 'could not be parsed'}`))));
  }
  constructor(file, gltf) {
    this.root = gltf.scene;
    this.clip = gltf.animations[0];
    if (!this.clip) throw new Error(`${file}: no animation`);
    this.duration = this.clip.duration;
    this.objs = []; this.root.traverse((o) => { if (o.isBone) this.objs.push(o); });
    this.nodes = this.objs.map((o) => ({ name: o.name }));
    const idx = new Map(this.objs.map((o, i) => [o, i]));
    this.parent = this.objs.map((o) => (o.parent && idx.has(o.parent) ? idx.get(o.parent) : -1));
    this.root.updateMatrixWorld(true);
    this.rest = this.objs.map((o) => Array.from(o.matrixWorld.elements));
    this.mixer = new THREE.AnimationMixer(this.root);
    this.mixer.clipAction(this.clip).play();
  }
  find(re) { const i = this.nodes.findIndex((n) => re.test(n.name)); if (i < 0) throw new Error(`joint ${re} not found`); return i; }
  world(t) {
    this.mixer.setTime(Math.min(t, this.duration));
    this.root.updateMatrixWorld(true);
    return this.objs.map((o) => Array.from(o.matrixWorld.elements));
  }
}
