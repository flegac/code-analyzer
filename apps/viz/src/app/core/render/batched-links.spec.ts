import { describe, expect, it } from 'vitest';

import { BatchedLinks } from './batched-links';

const node = (x: number, y: number, z: number) => ({ x, y, z });

describe('BatchedLinks', () => {
  it('draws every link as one segment between its ends, in one object', () => {
    const links = new BatchedLinks();
    const a = node(0, 0, 0);
    const b = node(1, 2, 3);

    links.set([{ source: a, target: b, color: '#ff0000' }, { source: b, target: a, color: '#00ff00' }], 0.5);

    const position = links.object.geometry.getAttribute('position');
    expect(links.count).toBe(2);
    expect(links.object.geometry.drawRange.count).toBe(4);
    expect([position.getX(1), position.getY(1), position.getZ(1)]).toEqual([1, 2, 3]);
    expect(links.object.geometry.getAttribute('color').getX(0)).toBeCloseTo(1);
  });

  it('follows the nodes when they move', () => {
    const links = new BatchedLinks();
    const a = node(0, 0, 0);
    links.set([{ source: a, target: node(1, 1, 1), color: '#ffffff' }], 1);

    a.x = 5;
    links.update();

    expect(links.object.geometry.getAttribute('position').getX(0)).toBe(5);
  });

  it('keeps a node without a position from breaking the drawing', () => {
    const links = new BatchedLinks();

    links.set([{ source: node(NaN, 0, 0), target: node(1, 1, 1), color: '#ffffff' }], 1);

    expect(links.object.geometry.getAttribute('position').getX(0)).toBe(0);
  });
});
