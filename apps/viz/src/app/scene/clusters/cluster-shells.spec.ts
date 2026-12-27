import { describe, expect, it } from 'vitest';
import { sphereColor } from './cluster-shells';

describe('sphereColor', () => {
  it('is white whatever the cluster in the white mode', () => {
    expect(sphereColor('white', 1, '#ff0000')).toBe('#ffffff');
    expect(sphereColor('white', 3, undefined)).toBe('#ffffff');
  });

  it('gives each nesting level its colour, the deepest ones sharing the last', () => {
    expect(sphereColor('levels', 1, '#ff0000')).not.toBe(sphereColor('levels', 2, '#ff0000'));
    expect(sphereColor('levels', 9, undefined)).toBe(sphereColor('levels', 4, undefined));
  });

  it('keeps the colour of the cluster in the cluster mode, and the sub-clusters white', () => {
    expect(sphereColor('clusters', 1, '#ff0000')).toBe('#ff0000');
    expect(sphereColor('clusters', 2, '#ff0000')).toBe('#ffffff');
  });
});
