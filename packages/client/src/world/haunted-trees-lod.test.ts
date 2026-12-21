import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS } from '@ahoy/shared';
import { buildDeadWood } from './haunted-trees';

const def = ISLANDS.find(i => i.id === 'rumour_rock')!;

describe('dead wood mid-distance detail', () => {
  it('draws far fewer triangles, is built only on first use and swaps back exactly', () => {
    const w = buildDeadWood(def, 'high');
    const full = w.drawnTriangles, children = w.group.children.length;
    expect(full).toBe(w.triangles);
    w.setMid(true);
    expect(w.group.children.length).toBe(children * 2);                 // the mid set exists now, alongside the full one
    expect(w.drawnTriangles).toBeLessThan(full * 0.6);
    expect(w.drawnTriangles).toBeGreaterThan(0);
    const shown = w.group.children.filter(c => c.visible);
    expect(shown.length).toBe(children);
    expect(shown.every(c => c.name.endsWith(':mid'))).toBe(true);
    w.setMid(true);                                                      // idempotent: no second build
    expect(w.group.children.length).toBe(children * 2);
    w.setMid(false);
    expect(w.drawnTriangles).toBe(full);
    expect(w.group.children.filter(c => c.visible).every(c => !c.name.endsWith(':mid'))).toBe(true);
    w.dispose();
  });

  it('is the same trees: shared instance buffers, and each model keeps the full model\'s extents', () => {
    const w = buildDeadWood(def, 'high');
    const fullBoxes = w.meshes.map(m => { m.geometry.computeBoundingBox(); return { box: m.geometry.boundingBox!.clone(), height: m.geometry.boundingBox!.max.y }; });
    w.setMid(true);
    const mids = w.group.children.filter(c => c.name.endsWith(':mid')) as THREE.InstancedMesh[];
    expect(mids.length).toBe(w.meshes.length);
    mids.forEach((m, i) => {
      const f = w.meshes[i]!;
      expect(m.instanceMatrix).toBe(f.instanceMatrix);                  // one placement, never two that could disagree
      expect(m.instanceColor).toBe(f.instanceColor);
      expect(m.count).toBe(f.count);
      m.geometry.computeBoundingBox();
      const a = fullBoxes[i]!, b = m.geometry.boundingBox!, tol = 0.35 * a.height;   // trees keep their limbs; a bush only loses its finest twigs
      for (const k of ['x', 'y', 'z'] as const) {
        expect(Math.abs(b.max[k] - a.box.max[k])).toBeLessThanOrEqual(f.name.includes('bush') ? tol : 0.06);
        expect(Math.abs(b.min[k] - a.box.min[k])).toBeLessThanOrEqual(f.name.includes('bush') ? tol : 0.06);
      }
    });
    w.dispose();
  });

  it('also saves on the low tier that phones and tablets default to', () => {
    const w = buildDeadWood(def, 'low');
    const full = w.drawnTriangles;
    w.setMid(true);
    expect(w.drawnTriangles).toBeLessThan(full * 0.9);
    w.dispose();
  });
});
