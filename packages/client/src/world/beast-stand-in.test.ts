import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { WolfFigure } from './wolf-figure';
import { TigerFigure } from './tiger-figure';
import { beastStandIn } from './beast-stand-in';

const meshes = (o: THREE.Object3D): number => { let n = 0; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) n++; }); return n; };

describe('a beast whose model has not arrived', () => {
  it('has a body to look at (never just a health bar)', () => {
    const b = beastStandIn(0x888888, 1.5);
    expect(meshes(b)).toBeGreaterThanOrEqual(6);
    const box = new THREE.Box3().setFromObject(b), size = box.getSize(new THREE.Vector3());
    expect(size.z).toBeGreaterThan(1); expect(size.y).toBeGreaterThan(0.5);
    expect(box.min.y).toBeGreaterThanOrEqual(-0.01);
  });
  it('a wolf and a tiger show it until their model is built', () => {
    const w = new WolfFigure('alpha', 1), t = new TigerFigure(1);
    expect(meshes(w.root)).toBeGreaterThan(0); expect(meshes(t.root)).toBeGreaterThan(0);
    w.dispose(); t.dispose();
  });
});
