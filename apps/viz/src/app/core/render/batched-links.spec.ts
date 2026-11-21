import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, encodeKeys } from '../graph/table-keys';
import { BatchedLinks } from './batched-links';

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
