import { describe, expect, it } from 'vitest';

import { BatchedParticles } from './batched-particles';

const node = (x: number) => ({ x, y: 0, z: 0 });

describe('BatchedParticles', () => {
  it('keeps every dot between the surfaces of the two ends, moving towards the target', () => {
    const particles = new BatchedParticles();
    particles.set([{ source: node(0), target: node(100), color: '#ffffff', sourceRadius: 10, targetRadius: 10 }], 2, 1);

    particles.update(0);
    const first = [...particles.object.geometry.getAttribute('position').array];
    particles.update(500);
    const later = particles.object.geometry.getAttribute('position').array;

    for (const x of [first[0], first[3], later[0], later[3]]) {
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x).toBeLessThanOrEqual(90);
    }
    expect(later[0]).not.toBe(first[0]);
  });

  it('draws nothing without links', () => {
    const particles = new BatchedParticles();
    particles.set([], 2, 1);
    expect(particles.object.visible).toBe(false);
  });
});
