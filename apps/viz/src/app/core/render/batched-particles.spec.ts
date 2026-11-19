import { describe, expect, it } from 'vitest';

import { BatchedParticles } from './batched-particles';

const node = (x: number) => ({ x, y: 0, z: 0 });

describe('BatchedParticles', () => {
  it('keeps every dot between the surfaces of the two ends, moving towards the target', () => {
    const particles = new BatchedParticles();
    particles.set([{ source: node(0), target: node(100), color: '#ffffff', sourceRadius: 10, targetRadius: 10 }], 2);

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
    particles.set([], 2);
    expect(particles.object.visible).toBe(false);
  });

  it('runs the dots the other way, from the target back to the source, when asked', () => {
    const particles = new BatchedParticles();
    particles.set([{ source: node(0), target: node(100), color: '#ffffff', reverse: true }], 1);

    particles.update(0);
    const firstX = particles.object.geometry.getAttribute('position').array[0] as number;
    // the dot starts at the target, where the arrowhead is
    expect(firstX).toBeCloseTo(100, 3);
    particles.update(500);
    const laterX = particles.object.geometry.getAttribute('position').array[0] as number;
    // and climbs back up towards the source
    expect(laterX).toBeLessThan(firstX);
    expect(laterX).toBeGreaterThan(0);
  });
});
