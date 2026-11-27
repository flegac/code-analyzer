import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, encodeKeys } from '../graph/table-keys';
import { BatchedLinks, CURVE_SEGMENTS, SOURCE_SHARE, STEEP_SHARE, TREE_SEGMENTS } from './batched-links';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

const at = (id: string, x: number, y = 0, card?: { width: number; height: number; rows?: Record<string, number> }): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  if (card) node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => card, rowOffset: (member) => card.rows?.[member] ?? null };
  return node;
};

const segment = (links: BatchedLinks, index = 0): number[] => {
  const start = links.object.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute;
  const end = links.object.geometry.getAttribute('instanceEnd') as THREE.InterleavedBufferAttribute;
  return [start.getX(index), start.getY(index), end.getX(index), end.getY(index)];
};

describe('BatchedLinks', () => {
  it('draws every link in one object, from the border of what it leaves to the border of what it reaches', () => {
    const links = new BatchedLinks();
    links.set([{ source: at('a', 0), target: at('b', 10, 0, { width: 4, height: 2 }), color: '#ff0000' }], 0.5);
    links.update(axes);

    expect(links.count).toBe(1);
    expect(segment(links)).toEqual([1, 0, 8, 0]);
  });

  it('starts a reference from the row of its key, on the side facing the table it leads to', () => {
    const orders = at('orders', 0, 0, { width: 10, height: 6, rows: { 'orders/customer_id': 1.5 } });
    orders.write(KEY_TARGETS, encodeKeys([{ target: 'customer', columns: ['orders/customer_id'], inferred: false }]));
    const links = new BatchedLinks();
    links.set([{ source: orders, target: at('customer', -40, 0, { width: 10, height: 6 }), color: '#fff' }], 1);
    links.update(axes);

    const [x, y] = segment(links);
    expect([x, y]).toEqual([-5, 1.5]);
  });

  it('follows the nodes when they move', () => {
    const links = new BatchedLinks();
    const a = at('a', 0);
    links.set([{ source: a, target: at('b', 10), color: '#ffffff' }], 1);
    a.x = 5;
    links.update(axes);

    expect(segment(links)[0]).toBe(6);
  });
});

describe('the colour of a link', () => {
  const colour = (links: BatchedLinks, attribute: string, index = 0): number[] => {
    const colors = links.object.geometry.getAttribute(attribute) as THREE.InterleavedBufferAttribute;
    return [colors.getX(index), colors.getY(index), colors.getZ(index)];
  };

  it('grows from a dim source to the full colour at the target', () => {
    expect(SOURCE_SHARE).toBeLessThan(0.2);
    const links = new BatchedLinks();
    links.set([{ source: at('a', 0), target: at('b', 10), color: '#ff0000' }], 1);
    const from = colour(links, 'instanceColorStart');
    const to = colour(links, 'instanceColorEnd');
    expect(from[0]).toBeCloseTo(SOURCE_SHARE, 6);
    expect(to[0]).toBeCloseTo(1, 6);
    expect(to[0]).toBeGreaterThan(from[0]);
    // the hue is untouched: only the strength changes
    expect(from[1]).toBe(0);
    expect(to[1]).toBe(0);
  });

  it('runs the gradient the other way when the link leaves a mart', () => {
    const links = new BatchedLinks();
    links.set([{ source: at('mart', 0), target: at('raw', 10), color: '#ff0000', reverse: true }], 1);
    const from = colour(links, 'instanceColorStart');
    const to = colour(links, 'instanceColorEnd');
    expect(from[0]).toBeCloseTo(1, 6);
    expect(to[0]).toBeCloseTo(SOURCE_SHARE, 6);
  });

  it('sharpens the gradient of a steep link: fainter at its dim end, darker through its middle', () => {
    const links = new BatchedLinks();
    links.set(
      [
        { source: at('a', 0), target: at('b', 10), color: '#00ff00' },
        { source: at('a', 0), target: at('b', 10), color: '#00ff00', steep: true },
      ],
      1, 1.5, 1, true,
    );
    const middle = CURVE_SEGMENTS / 2;
    expect(colour(links, 'instanceColorStart', CURVE_SEGMENTS)[1]).toBeCloseTo(STEEP_SHARE, 6);
    expect(colour(links, 'instanceColorStart', CURVE_SEGMENTS + middle)[1]).toBeLessThan(colour(links, 'instanceColorStart', middle)[1]);
    expect(colour(links, 'instanceColorEnd', 2 * CURVE_SEGMENTS - 1)[1]).toBeCloseTo(1, 6);
  });

  it('spreads the progression over the segments of a curved link', () => {
    const links = new BatchedLinks();
    links.set([{ source: at('a', 0), target: at('b', 10), color: '#00ff00' }], 1, 1.5, 1, true);
    const first = colour(links, 'instanceColorStart', 0);
    const last = colour(links, 'instanceColorEnd', CURVE_SEGMENTS - 1);
    expect(first[1]).toBeCloseTo(SOURCE_SHARE, 6);
    expect(last[1]).toBeCloseTo(1, 6);
    expect(last[1]).toBeGreaterThan(first[1]);
  });
});

describe('a group of gathered links', () => {
  // two links from the same table (at the origin) up to two cards: a trunk up to the junction at (0, 10), then a branch
  // each, 10 long to the left, 20 long upwards
  const v = (x: number, y: number) => new THREE.Vector3(x, y, 0);
  const way = (points: THREE.Vector3[], branch: string, to: number) => ({ points, group: 'g', common: 'start' as const, pieces: [{ id: 'trunk', to: 10 }, { id: branch, to }], span: 30 });
  const ends = [way([v(0, 0), v(0, 10), v(-10, 10)], 'left', 20), way([v(0, 0), v(0, 10), v(0, 30)], 'up', 30)].map((gathered, index) => ({
    source: at(`map${index}`, 0),
    target: at(`hub${index}`, 0, 20),
    color: '#ff0000',
    route: { bend: 0, target: 0, gathered },
  }));
  const colour = (links: BatchedLinks, index: number): number => (links.object.geometry.getAttribute('instanceColorEnd') as THREE.InterleavedBufferAttribute).getX(index);

  it('draws the trunk once: the second link starts at the junction, then runs its own branch', () => {
    const links = new BatchedLinks();
    links.set(ends, 1, 1.5, 1, true);
    links.update(axes);
    // a link of a tree has room for its turns
    expect(segment(links, 0).slice(0, 2)).toEqual([0, 0]);
    // the first link draws from the table; the second has nothing below the junction
    expect(segment(links, TREE_SEGMENTS).slice(0, 2)).toEqual([0, 10]);
    // both reach their own card
    expect(segment(links, TREE_SEGMENTS - 1).slice(2)).toEqual([-10, 10]);
    expect(segment(links, 2 * TREE_SEGMENTS - 1).slice(2)).toEqual([0, 30]);
  });

  it('runs through the points of its way, and colours each by how far it stands from the common end', () => {
    const [first, second] = ends.map((end) => {
      const batch = new BatchedLinks();
      batch.set([end], 1, 1.5, 1, true);
      batch.update(axes);
      return batch;
    });
    // the trunk is one segment, the same for both, ending at the junction in one colour: a third of the longest way
    expect(segment(first, 0)).toEqual([0, 0, 0, 10]);
    expect(segment(second, 0)).toEqual([0, 0, 0, 10]);
    expect(colour(first, 0)).toBeCloseTo(SOURCE_SHARE + (1 - SOURCE_SHARE) / 3);
    expect(colour(second, 0)).toBeCloseTo(colour(first, 0));
    // the shorter way stops at two thirds of the gradient, the longer one at its end
    expect(colour(first, 1)).toBeCloseTo(SOURCE_SHARE + ((1 - SOURCE_SHARE) * 2) / 3);
    expect(colour(second, 1)).toBeCloseTo(1);
  });

  it('gives a link its usual room again when it leaves its tree', () => {
    const links = new BatchedLinks();
    const alone = [{ ...ends[0], route: { bend: 0, target: 0, gathered: ends[0].route.gathered as typeof ends[0]['route']['gathered'] | undefined } }];
    links.set(alone, 1, 1.5, 1, true);
    links.update(axes);
    alone[0].route.gathered = undefined;
    links.update(axes);
    expect((links.object.geometry.getAttribute('instanceStart') as THREE.InterleavedBufferAttribute).count).toBe(CURVE_SEGMENTS);
  });
});

describe('BatchedLinks.pick', () => {
  const camera = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 100);
  camera.position.set(0, 0, 10);
  camera.updateMatrixWorld(true);
  const view = { width: 100, height: 100 };

  it('finds the link whose line is under the pointer, and none far from any', () => {
    const links = new BatchedLinks();
    links.set(
      [
        { source: at('a', -30, 20), target: at('b', 30, 20), color: '#fff', id: 'top' },
        { source: at('c', -30, -20), target: at('d', 30, -20), color: '#fff', id: 'bottom' },
      ],
      1,
    );
    links.update(axes);
    // one unit of the scene is one pixel here, the y axis pointing up on the screen
    expect(links.pick({ x: 0, y: 0.4 }, camera, view, 4)?.id).toBe('top');
    expect(links.pick({ x: 0, y: -0.4 }, camera, view, 4)?.id).toBe('bottom');
    expect(links.pick({ x: 0, y: 0 }, camera, view, 4)).toBeNull();
  });
});
