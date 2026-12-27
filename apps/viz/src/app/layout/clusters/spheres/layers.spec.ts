import { describe, expect, it } from 'vitest';

import { outerReach, ownLayers } from './layers';

const options = { depth: 2, unit: 1, fixedLayers: true };

describe('ownLayers', () => {
  it('parts the layers enough for the cards of each to clear those of the next', () => {
    const points = ownLayers(10, 0, options);
    const reach = (layer: number) => (layer === 0 ? 6 : 0);
    const cards = ownLayers(10, 0, { ...options, reach });

    expect(cards[1] - cards[0]).toBeGreaterThanOrEqual(6);
    expect(cards[1] - cards[0]).toBeGreaterThan(points[1] - points[0]);
    expect(outerReach(cards, reach)).toBe(0);
  });

  it('keeps the first layer clear of what is at the middle, cards included', () => {
    const [first] = ownLayers(4, 10, { ...options, reach: () => 3 });

    expect(first).toBeGreaterThanOrEqual(10 + 3);
  });

  it('grows the spheres until each layer holds its own cards', () => {
    const spread = (layer: number) => (layer === 0 ? 20000 : 0);
    const [first] = ownLayers(10, 0, { ...options, spread });

    expect(4 * Math.PI * first ** 2).toBeGreaterThanOrEqual(20000);
    expect(ownLayers(10, 0, { ...options, spread: () => 0 })).toEqual(ownLayers(10, 0, options));
  });
});
