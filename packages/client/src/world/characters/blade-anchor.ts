// Where a model's weapon edge runs, so the slash trail (slash-fx.ts) follows the real blade instead of a fixed fan: the hilt end and the tip of the
// cutting part, in the space of the object the blade moves with (a hand prop, or the joint a skinned blade is bound to). Worked out once per model
// from the weapon's own vertices and cached on its (shared) geometry, so every fighter wearing that model gets it for free.
import * as THREE from 'three';

export type V3 = [number, number, number];
/** The cutting part of a weapon: `base` (towards the hilt) to `tip`, in `obj`'s local space. */
export interface BladeAnchor { obj: THREE.Object3D; base: V3; tip: V3 }

const _v = new THREE.Vector3(), _p = new THREE.Vector3(), _m = new THREE.Matrix4();

/**
 * A rigid weapon mesh held by its parent (the hand): the tip is the vertex farthest from the parent's origin (the grip), the near end the closest one;
 * the cutting part starts `from` of the way along. Returned in the mesh's own space.
 */
export function propBlade(mesh: THREE.Mesh, from = 0.3): { base: V3; tip: V3 } | null {
  const key = `propBlade:${from}`, hit = mesh.geometry.userData[key] as { base: V3; tip: V3 } | undefined;
  if (hit) return hit;
  const pos = mesh.geometry.getAttribute('position'); if (!pos || pos.count < 2) return null;
  mesh.updateMatrix();
  let far = -1, near = Infinity; const tip = new THREE.Vector3(), end = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    _v.fromBufferAttribute(pos, i); _p.copy(_v).applyMatrix4(mesh.matrix);
    const d = _p.lengthSq();
    if (d > far) { far = d; tip.copy(_v); }
    if (d < near) { near = d; end.copy(_v); }
  }
  const base = end.lerp(tip, from);
  const out = { base: base.toArray() as V3, tip: tip.toArray() as V3 };
  mesh.geometry.userData[key] = out;
  return out;
}

/**
 * A skinned blade driven by one joint (the Paladin's sword on mixamorigSword_joint): the vertices mostly bound to that joint, taken into the joint's
 * bind space; the tip is the farthest from the joint, the cutting part starts `from` of the way out. Null when no vertex follows the joint.
 */
export function jointBlade(mesh: THREE.SkinnedMesh, joint: THREE.Bone, from = 0.25): { base: V3; tip: V3 } | null {
  const key = `jointBlade:${joint.name}:${from}`, hit = mesh.geometry.userData[key] as { base: V3; tip: V3 } | null | undefined;
  if (hit !== undefined) return hit;
  const g = mesh.geometry, pos = g.getAttribute('position'), si = g.getAttribute('skinIndex'), sw = g.getAttribute('skinWeight');
  const j = mesh.skeleton.bones.indexOf(joint);
  if (!pos || !si || !sw || j < 0) { g.userData[key] = null; return null; }
  _m.multiplyMatrices(mesh.skeleton.boneInverses[j]!, mesh.bindMatrix);
  let far = -1, near = Infinity, n = 0; const tip = new THREE.Vector3(), end = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    let w = 0; for (let k = 0; k < 4; k++) if (si.getComponent(i, k) === j) w += sw.getComponent(i, k);
    if (w < 0.5) continue;
    n++; _p.fromBufferAttribute(pos, i).applyMatrix4(_m);
    const d = _p.lengthSq();
    if (d > far) { far = d; tip.copy(_p); }
    if (d < near) { near = d; end.copy(_p); }
  }
  const out = n >= 3 ? { base: end.lerp(tip, from).toArray() as V3, tip: tip.toArray() as V3 } : null;
  g.userData[key] = out;
  return out;
}
