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

  it('draws an arrowhead at the target end when asked, its tip on the surface of the target', () => {
    const links = new BatchedLinks();
    const source = node(0, 0, 0);
    const target = node(100, 0, 0);

    links.set([{ source, target, color: '#ffffff', targetRadius: 10 }], 1, 20);

    const position = links.object.geometry.getAttribute('position');
    expect(links.object.geometry.drawRange.count).toBe(10);
    // each barb runs from the tip, at 90, back towards the source
    for (let barb = 1; barb <= 4; barb++) {
      expect(position.getX(barb * 2)).toBeCloseTo(90);
      expect(position.getX(barb * 2 + 1)).toBeLessThan(80);
    }
  });

  it('draws no arrowhead when none is asked', () => {
    const links = new BatchedLinks();

    links.set([{ source: node(0, 0, 0), target: node(10, 0, 0), color: '#ffffff' }], 1);

    expect(links.object.geometry.drawRange.count).toBe(2);
  });
});
