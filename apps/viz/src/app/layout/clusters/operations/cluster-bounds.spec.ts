import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../../graph/model/graph-node';
import { clusterBounds, clusterLabel, fitInRooms, clusterTitle, footprintOf, shortName, smallestHit } from './cluster-bounds';

const node = (id: string, group: string | number | null, x: number, y = 0, z = 0, radius = 0): GraphNode => {
  const result = new GraphNode(id);
  Object.assign(result, { x, y, z });
  result.write('group', group);
  result.write('radius', radius);
  return result;
};

const inProject = (result: GraphNode, project: string): GraphNode => {
  result.write('project', project);
  return result;
};

describe('clusterBounds', () => {
  it('splits a group found in several sub-projects: a cluster never spans two of them', () => {
    const nodes = [
      inProject(node('a1', 'isolated', 0), 'rust/a'),
      inProject(node('a2', 'isolated', 10), 'rust/a'),
      inProject(node('b1', 'isolated', 1000), 'python/b'),
      inProject(node('b2', 'isolated', 1010), 'python/b'),
      inProject(node('c1', 'own', 0), 'rust/a'),
      inProject(node('c2', 'own', 5), 'rust/a'),
    ];
    const bounds = clusterBounds(nodes, { minSize: 2 });
    const isolated = bounds.filter((cluster) => cluster.group === 'isolated');
    expect(isolated).toHaveLength(2);
    expect(Math.max(...isolated.map((cluster) => cluster.radius))).toBeLessThan(20);
    expect(isolated.map((cluster) => cluster.project).sort()).toEqual(['python/b', 'rust/a']);
    expect(bounds.find((cluster) => cluster.group === 'own')?.project).toBeUndefined();
    expect(clusterTitle(isolated[0])).toMatch(/isolated \((a|b)\)/);
  });

  it('centres a cluster on its nodes and holds them all, no more', () => {
    const [bounds] = clusterBounds([node('a', 'g', -10), node('b', 'g', 10)], { minSize: 2 });
    expect(Math.hypot(bounds.center.x, bounds.center.y, bounds.center.z)).toBeLessThan(1e-6);
    expect(bounds.size).toBe(2);
    expect(bounds.radius).toBeCloseTo(10, 1);
  });

  it('counts the radius of the nodes', () => {
    const [thin] = clusterBounds([node('a', 'g', -10), node('b', 'g', 10)], { minSize: 2 });
    const [fat] = clusterBounds([node('a', 'g', -10, 0, 0, 5), node('b', 'g', 10, 0, 0, 5)], { minSize: 2 });
    expect(fat.radius).toBeGreaterThan(thin.radius);
  });

  it('ignores lone nodes, nodes without cluster and unpositioned nodes', () => {
    const nodes = [node('a', 'g', 0), node('b', null, 1), node('c', null, 2), node('d', 'h', NaN), node('e', 'h', 3)];
    expect(clusterBounds(nodes, { minSize: 2 })).toEqual([]);
  });

  it('does not take a nearly empty group for a cluster', () => {
    const few = [node('p', 'p', 0), node('p.a', 'p', 1), node('p.b', 'p', 2)];
    const enough = [node('q', 'q', 0), ...['a', 'b', 'c', 'd'].map((name, i) => node(`q.${name}`, 'q', i))];
    expect(clusterBounds([...few, ...enough]).map((cluster) => cluster.group)).toEqual(['q']);
  });

  it('does not count the node naming the group among the nodes inside it', () => {
    const nodes = [node('p', 'p', 0), node('p.a', 'p', 1), node('p.b', 'p', 2), node('p.c', 'p', 3)];
    expect(clusterBounds(nodes)).toEqual([]);
    expect(clusterBounds(nodes, { minSize: 3 })).toHaveLength(1);
  });

  it('tells clusters apart, numbers included', () => {
    const nodes = [node('a', 1, 0), node('b', 1, 2), node('c', 2, 50), node('d', 2, 52)];
    expect(clusterBounds(nodes, { minSize: 2 }).map((bounds) => bounds.group)).toEqual([1, 2]);
  });
});

describe('clusterBounds on spheres', () => {
  it('makes one cluster per sphere a group has nodes on', () => {
    const nodes = [node('a', 'g', 10), node('b', 'g', -10), node('c', 'g', 20), node('d', 'g', -20)];
    const bounds = clusterBounds(nodes, { minSize: 2, spheresOf: () => ({ center: { x: 0, y: 0, z: 0 }, radii: [10, 20] }) });
    expect(bounds.map((cluster) => [cluster.group, cluster.layer, cluster.size])).toEqual([
      ['g', 1, 2],
      ['g', 2, 2],
    ]);
    expect(new Set(bounds.map((cluster) => cluster.key)).size).toBe(2);
  });

  it('measures from the centre of the system of each node', () => {
    const nodes = [node('a', 'g', 110), node('b', 'g', 90), node('c', 'g', 120), node('d', 'g', 80)];
    const bounds = clusterBounds(nodes, { minSize: 2, spheresOf: () => ({ center: { x: 100, y: 0, z: 0 }, radii: [10, 20] }) });
    expect(bounds.map((cluster) => cluster.layer)).toEqual([1, 2]);
  });

  it('keeps one cluster per group without spheres', () => {
    expect(clusterBounds([node('a', 'g', 10), node('b', 'g', 20)], { minSize: 2 })).toHaveLength(1);
  });
});

describe('smallestHit', () => {
  it('picks the most specific cluster', () => {
    const at = (key: string, radius: number) => ({ key, group: key, layer: null, size: 2, members: [], center: { x: 0, y: 0, z: 0 }, radius });
    expect(smallestHit([at('big', 30), at('small', 5), at('mid', 10)])?.key).toBe('small');
    expect(smallestHit([])).toBeNull();
  });
});

describe('clusterTitle', () => {
  it('keeps the tail of a dotted name', () => {
    expect(shortName('app.core.services')).toBe('core.services');
    expect(shortName('app')).toBe('app');
    expect(clusterTitle({ group: 'app.core.services', layer: null })).toBe('core.services');
    expect(clusterTitle({ group: 'app.core.services', layer: 2 })).toBe('core.services · 2');
    expect(clusterTitle({ group: 4, layer: null })).toBe('cluster 4');
  });
});

describe('clusterLabel', () => {
  it('names numbered clusters', () => {
    expect(clusterLabel({ group: 3, layer: null })).toBe('cluster 3');
    expect(clusterLabel({ group: 'app.core', layer: null })).toBe('app.core');
  });

  it('tells the sphere', () => {
    expect(clusterLabel({ group: 'app', layer: 2 })).toBe('app · sphere 2');
  });
});

describe('fitInRooms', () => {
  const room = { center: { x: 0, y: 0, z: 0 }, width: 20, height: 20, depth: 20 };
  const sphere = (x: number, radius: number) => ({ key: 'a', group: 'a', layer: null, size: 5, members: [], center: { x, y: 0, z: 0 }, radius });

  it('shrinks a sphere that reaches past the block it is in', () => {
    expect(fitInRooms([sphere(4, 30)], [room])[0].radius).toBe(6);
  });

  it('leaves alone a sphere that fits, or that is in no block', () => {
    expect(fitInRooms([sphere(0, 8)], [room])[0].radius).toBe(8);
    expect(fitInRooms([sphere(50, 30)], [room])[0].radius).toBe(30);
    expect(fitInRooms([sphere(0, 30)], [])[0].radius).toBe(30);
  });
});

describe('clusterBounds as rectangles', () => {
  it('holds cards in a rectangle, with a margin, when every node of the cluster is a card', () => {
    const nodes = [node('a', 'g', 0, 0), node('b', 'g', 30, 10), node('c', 'g', 10, -10), node('d', 'g', 20, 0)];
    const bounds = clusterBounds(nodes, { minSize: 2, boxOf: () => ({ width: 10, height: 6 }), boxMargin: 1 });
    expect(bounds).toHaveLength(1);
    expect(bounds[0].half).toEqual({ x: 21, y: 14 });
    expect(bounds[0].center).toMatchObject({ x: 15, y: 0 });
    expect(bounds[0].radius).toBeCloseTo(Math.hypot(21, 14));
  });

  it('stays a sphere when a node of the cluster is no card', () => {
    const nodes = [node('a', 'g', 0), node('b', 'g', 10), node('c', 'g', 20)];
    const bounds = clusterBounds(nodes, { minSize: 2, boxOf: (n) => (n.id === 'a' ? null : { width: 4, height: 4 }) });
    expect(bounds[0].half).toBeUndefined();
  });
});

describe('footprintOf', () => {
  it('takes the card as drawn, else the size the layout gave, else a square round the node', () => {
    const drawn = node('a', 'g', 0);
    drawn.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width: 7, height: 5 }) };
    expect(footprintOf(drawn, 2)).toEqual({ width: 7, height: 5 });

    const planned = node('b', 'g', 0);
    planned.write('cardWidth', 10);
    planned.write('cardHeight', 6);
    expect(footprintOf(planned, 2)).toEqual({ width: 20, height: 12 });

    expect(footprintOf(node('c', 'g', 0, 0, 0, 3), 2)).toEqual({ width: 6, height: 6 });
  });

  it('keeps a cluster a rectangle when one of its nodes is no card', () => {
    const nodes = [node('a', 'g', 0), node('b', 'g', 30), node('c', 'g', 60)];
    nodes[0].write('cardWidth', 10);
    nodes[0].write('cardHeight', 6);
    const bounds = clusterBounds(nodes, { minSize: 2, boxOf: (n) => footprintOf(n, 1) });
    expect(bounds[0].half).toBeDefined();
  });
});

describe('the band over a rectangle', () => {
  it('stands over the cards: the rectangle grows upwards only, its middle going up with it', () => {
    const nodes = [node('a', 'g', 0, 0), node('b', 'g', 30, 10), node('c', 'g', 10, -10), node('d', 'g', 20, 0)];
    const plain = clusterBounds(nodes, { minSize: 2, boxOf: () => ({ width: 10, height: 6 }), boxMargin: 1 })[0];
    const titled = clusterBounds(nodes, { minSize: 2, boxOf: () => ({ width: 10, height: 6 }), boxMargin: 1, boxAbove: 4 })[0];
    expect(titled.half).toEqual({ x: plain.half!.x, y: plain.half!.y + 2 });
    expect(titled.center.y).toBeCloseTo(plain.center.y + 2);
    // the top is 4 higher, the bottom where it was
    expect(titled.center.y + titled.half!.y).toBeCloseTo(plain.center.y + plain.half!.y + 4);
    expect(titled.center.y - titled.half!.y).toBeCloseTo(plain.center.y - plain.half!.y);
  });
});
