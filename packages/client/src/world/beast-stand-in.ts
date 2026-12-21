// A plain low-poly four-legged body shown in place of a wolf or tiger while its model file is still arriving (or for good when the file fails to load), so an enemy is never
// invisible with only its health bar showing. Four small shared parts; removed the moment the real model is built.
import * as THREE from 'three';

const geo = { body: new THREE.CapsuleGeometry(0.22, 0.7, 3, 8), head: new THREE.SphereGeometry(0.17, 8, 6), leg: new THREE.CylinderGeometry(0.06, 0.05, 0.5, 5) };
const mats = new Map<number, THREE.MeshStandardMaterial>();
const matFor = (color: number): THREE.MeshStandardMaterial => { let m = mats.get(color); if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 }); mats.set(color, m); } return m; };

/** A beast about `size` metres long (nose to tail), facing +Z like the real models, feet on y = 0. Geometry and materials are shared, so there is nothing to dispose per body. */
export function beastStandIn(color: number, size: number): THREE.Group {
  const g = new THREE.Group(), m = matFor(color), k = size / 1.5;
  g.name = 'beast-stand-in';
  const body = new THREE.Mesh(geo.body, m); body.rotation.x = Math.PI / 2; body.position.set(0, 0.62 * k, -0.05 * k); body.scale.setScalar(k);
  const head = new THREE.Mesh(geo.head, m); head.position.set(0, 0.75 * k, 0.62 * k); head.scale.setScalar(k);
  g.add(body, head);
  for (const [x, z] of [[-0.14, 0.35], [0.14, 0.35], [-0.14, -0.4], [0.14, -0.4]] as const) { const l = new THREE.Mesh(geo.leg, m); l.position.set(x * k, 0.25 * k, z * k); l.scale.setScalar(k); g.add(l); }
  g.traverse((o) => { o.userData.skipAutoShadow = true; });
  return g;
}
