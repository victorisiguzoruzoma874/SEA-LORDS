import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ParticleSystem } from './particles';

describe('ParticleSystem spawn', () => {
  it('a new particle starts invisible and fades in, so a late spawn never flashes at full alpha', () => {
    const ps = new ParticleSystem(new THREE.Scene(), 32, true), a = (ps.points.geometry.getAttribute('aAlpha') as THREE.BufferAttribute);
    ps.spawn({ x: 0, y: 1, z: 0, life: 1, size: 1, color: new THREE.Color('#fff'), alpha: 0.8 });
    expect(a.getX(0)).toBe(0);
    ps.update(0.05); expect(a.getX(0)).toBeGreaterThan(0); expect(a.getX(0)).toBeLessThanOrEqual(0.8);
  });
});
