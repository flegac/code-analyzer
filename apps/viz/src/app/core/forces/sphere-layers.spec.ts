import { describe, expect, it } from 'vitest';

import { layersByConnectivity, layersByRole } from './sphere-layers';

describe('sphere layers', () => {
  it('puts data inside, operations in the middle and containers outside', () => {
    const { depth, layerOf } = layersByRole();

    expect(depth).toBe(3);
    expect([layerOf['field'], layerOf['constant'], layerOf['method'], layerOf['function'], layerOf['class'], layerOf['package']]).toEqual([1, 1, 2, 2, 3, 3]);
  });

  it('leaves every kind free by connectivity', () => {
    const { depth, layerOf } = layersByConnectivity(2);

    expect(depth).toBe(2);
    expect(Object.values(layerOf).every((layer) => layer === 0)).toBe(true);
  });
});
