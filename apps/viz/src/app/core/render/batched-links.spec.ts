import { describe, expect, it } from 'vitest';

import { BatchedLinks, CURVE_SEGMENTS } from './batched-links';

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

describe('BatchedLinks with bends', () => {
  it('draws a link that goes through a cluster as a curve of several segments, ends included', () => {
    const links = new BatchedLinks();
    const link = { source: node(0, 0, 0), target: node(10, 0, 0), color: '#ffffff', bends: [node(5, 8, 0)], tension: 0.8 };

    links.set([link], 1);

    expect(links.object.geometry.drawRange.count).toBe(CURVE_SEGMENTS * 2);
    const position = links.object.geometry.getAttribute('position');
    expect([position.getX(0), position.getY(0)]).toEqual([0, 0]);
    const last = CURVE_SEGMENTS * 2 - 1;
    expect(position.getX(last)).toBeCloseTo(10);
    expect(Math.max(...Array.from({ length: CURVE_SEGMENTS * 2 }, (_, index) => position.getY(index)))).toBeGreaterThan(1);
  });

  it('keeps the curve it draws for the dots that run along it', () => {
    const links = new BatchedLinks();
    const link: { source: ReturnType<typeof node>; target: ReturnType<typeof node>; color: string; bends: ReturnType<typeof node>[]; tension: number; curve?: Float32Array } = {
      source: node(0, 0, 0),
      target: node(10, 0, 0),
      color: '#ffffff',
      bends: [node(5, 8, 0)],
      tension: 1,
    };

    links.set([link], 1);

    expect(link.curve).toHaveLength((CURVE_SEGMENTS + 1) * 3);
  });

  it('stays straight without a tension', () => {
    const links = new BatchedLinks();

    links.set([{ source: node(0, 0, 0), target: node(10, 0, 0), color: '#ffffff', bends: [node(5, 8, 0)], tension: 0 }], 1);

    expect(links.object.geometry.drawRange.count).toBe(2);
  });
});
