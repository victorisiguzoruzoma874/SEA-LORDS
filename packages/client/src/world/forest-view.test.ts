import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ISLANDS } from '@ahoy/shared';
import { buildForest, forestPlan, forestViewOf, inView, type ViewCone } from './forest';
import { realisticTreeModels } from './tree-models';

function cone(cam: THREE.PerspectiveCamera): ViewCone | null {
  const d = cam.getWorldDirection(new THREE.Vector3());
  return forestViewOf(cam.fov, cam.aspect, d.x, d.y, d.z);
}

describe('forest view cone', () => {
  it('never drops a tree that is inside the real camera frustum (many poses, fields of view, pitches, aspects)', () => {
    let rng = 12345; const rand = () => (rng = (rng * 1664525 + 1013904223) >>> 0) / 2 ** 32;
    const def = ISLANDS[0]!, trees = forestPlan(def, 'high');
    let checked = 0, culledSomewhere = 0, nulls = 0;
    for (let k = 0; k < 400; k++) {
      const cam = new THREE.PerspectiveCamera(40 + rand() * 50, 0.7 + rand() * 1.5, 0.5, 4000);
      const px = def.x + (rand() - 0.5) * 900, pz = def.z + (rand() - 0.5) * 900;
      cam.position.set(px, 2 + rand() * 60, pz);
      const yaw = rand() * Math.PI * 2, pitch = (rand() - 0.5) * 1.1;
      cam.lookAt(px + Math.sin(yaw) * Math.cos(pitch) * 10, cam.position.y + Math.sin(pitch) * 10, pz + Math.cos(yaw) * Math.cos(pitch) * 10);
      cam.updateMatrixWorld(true); cam.updateProjectionMatrix();
      const view = cone(cam); if (!view) { nulls++; continue; }
      const fr = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
      const p = new THREE.Vector3(); let dropped = 0;
      for (const t of trees) {
        const ox = t.x - px, oz = t.z - pz;
        // a tree is on screen if any point of its trunk-to-crown column is inside the frustum
        let onScreen = false;
        for (const f of [0, 0.5, 1]) { p.set(t.x, t.y + t.h * f, t.z); if (fr.containsPoint(p)) { onScreen = true; break; } }
        if (onScreen) { checked++; expect(inView(view, ox, oz)).toBe(true); }
        if (!inView(view, ox, oz)) dropped++;
      }
      if (dropped > 0) culledSomewhere++;
    }
    expect(checked).toBeGreaterThan(500);        // the property was exercised
    expect(culledSomewhere).toBeGreaterThan(50); // and the cone really culls
    expect(nulls).toBeLessThan(200);
  });

  it('is disabled for steep views and always keeps the trees around the viewer', () => {
    expect(forestViewOf(55, 1.6, 0, -1, 0.02)).toBeNull();                       // looking straight down
    expect(forestViewOf(55, 1.6, 0, 0.99, 0.1)).toBeNull();                      // straight up
    const v = forestViewOf(55, 1.6, 0, 0, 1)!;
    expect(v.dz).toBeCloseTo(1, 6);
    expect(inView(v, 0, -30)).toBe(true);                                         // 30 m behind: kept (orbit cameras swing round)
    expect(inView(v, 0, -200)).toBe(false);                                       // 200 m behind: gone
    expect(inView(v, 0, 200)).toBe(true);
    expect(inView(null, 0, -9999)).toBe(true);
  });

  it('draws fewer triangles with a view, the same with none, and restores everything when the camera turns back', () => {
    const def = ISLANDS[0]!, plan = forestPlan(def, 'high');
    const f = buildForest(def, 'high', undefined, realisticTreeModels());
    const cx = def.x, cz = def.z - 500;                                            // 500 m south of the island centre, looking north at it
    f.setViewer(cx, cz, null); const all = f.triangles;
    const north = { dx: 0, dz: 1, cosHalf: Math.cos(1.0) };
    f.setViewer(cx, cz, north); const facing = f.triangles;
    const south = { dx: 0, dz: -1, cosHalf: Math.cos(1.0) };
    f.setViewer(cx, cz, south); const away = f.triangles;                          // same place, turned round: nothing of the island is ahead
    f.setViewer(cx, cz, north); const back = f.triangles;
    f.setViewer(cx, cz, null); const none = f.triangles;
    expect(plan.length).toBeGreaterThan(100);
    expect(away).toBeLessThan(all * 0.1);                                          // the forest behind the camera costs (almost) nothing
    expect(facing).toBeLessThanOrEqual(all); expect(facing).toBeGreaterThan(all * 0.5);
    expect(back).toBe(facing); expect(none).toBe(all);                             // turning back brings every tree back
    f.dispose();
  });

  it('culls the far tier (island seen from afar) per tree the same way, and tier switches bring the shown set up to date', () => {
    const def = ISLANDS[0]!;
    const f = buildForest(def, 'high', undefined, realisticTreeModels());
    const cx = def.x, cz = def.z - 500;
    f.setViewer(cx, cz, null);
    f.setDistance(1);                                                              // low-detail models, built on first use
    const farAll = f.triangles;
    expect(farAll).toBeGreaterThan(0);
    const north = { dx: 0, dz: 1, cosHalf: Math.cos(1.0) }, south = { dx: 0, dz: -1, cosHalf: Math.cos(1.0) };
    f.setViewer(cx, cz, south); const away = f.triangles;                          // looking away from the island: (almost) nothing submitted
    f.setViewer(cx, cz, north); const facing = f.triangles;
    expect(away).toBeLessThan(farAll * 0.1);
    expect(facing).toBeLessThanOrEqual(farAll); expect(facing).toBeGreaterThan(farAll * 0.5);
    f.setViewer(cx, cz, null); expect(f.triangles).toBe(farAll);                   // no cone: every tree again
    f.setViewer(cx, cz, south); f.setDistance(0); f.setViewer(cx, cz, north);      // back to the near tier while looking away, then turning to face it
    const nearFacing = f.triangles;
    f.setDistance(1); f.setViewer(cx, cz, north);
    expect(f.triangles).toBe(facing); expect(nearFacing).toBeGreaterThan(0);
    f.dispose();
  });
});
