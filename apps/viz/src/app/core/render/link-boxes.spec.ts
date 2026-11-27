import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../graph/graph-node';
import type { LayerBox } from './link-areas';
import { exitPaths } from './link-exits';
import { gatherPaths } from './link-gather';
import { linkPolyline } from './link-orthogonal';
import { routeBends, routeShapes } from './link-routing';
import { DEFAULT_CURVE, linkCurve } from './link-span';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

/** A card `width` by `height` whose middle is at (`x`, `y`). */
const card = (id: string, x: number, y: number, width = 10, height = 6): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width, height }), rowOffset: () => null };
  return node;
};
const inside = (points: readonly { x: number; y: number }[], box: LayerBox): boolean =>
  points.every((at) => at.x >= box.left - 1e-6 && at.x <= box.right + 1e-6 && at.y >= box.bottom - 1e-6 && at.y <= box.top + 1e-6);

// a schema whose box reaches far below its cards but not above them: going round a card in the way, a link inside it
// must pass under that card, not over it and out of the box
const box: LayerBox = { left: -40, right: 40, top: 4.5, bottom: -40 };
const [source, target, wall] = [card('a', -25, 0), card('b', 25, 0), card('wall', 0, 0, 12, 8)];

describe('a link inside one box', () => {
  it('bends round a card in its way without leaving its box (curves)', () => {
    const link = { source, target, box };
    const [bend] = routeBends([link], [source, target, wall], axes, 1, DEFAULT_CURVE);
    const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
    linkCurve(source, target, axes, 1, curve, true, bend, 0, DEFAULT_CURVE);
    const points = curve.getPoints(32);
    expect(inside(points, box)).toBe(true);
  });

  // the box open below the cards, or above them: either way, the link goes round on the side that keeps it in
  for (const room of [box, { left: -40, right: 40, top: 40, bottom: -4.5 }]) {
    it(`turns round a card in its way without leaving its box (right angles, room ${room.top > 10 ? 'above' : 'below'})`, () => {
      const link = { source, target, box: room };
      const [shape] = routeShapes([link], [source, target, wall], axes, 1, { ...DEFAULT_CURVE, orthogonal: true });
      const points = Array.from({ length: 32 }, () => new THREE.Vector3());
      const count = linkPolyline(points, source, target, axes, 1, shape);
      expect(inside(points.slice(0, count), room)).toBe(true);
    });
  }

  it('meets the others inside its box, in a tree', () => {
    const table = card('table', 0, -30);
    const sources = [card('p', -20, 0), card('q', 20, 0)];
    const ways = gatherPaths(sources.map((from) => ({ source: from, target: table, bundle: true, box })), [table, ...sources], axes, 1, false, 0.6, 40);
    for (const way of ways) expect(inside(way!.points, box)).toBe(true);
  });
});

describe('a link to another box', () => {
  it('does not go away from its destination when a way towards it is open', () => {
    const from: LayerBox = { left: -50, right: 0, top: 60, bottom: -60 };
    const to: LayerBox = { left: 20, right: 70, top: 60, bottom: -60 };
    const [a, b] = [card('stg', -25, -50), card('hub', 45, 50)];
    const [way] = exitPaths([{ source: a, target: b, crossing: { from, to, layers: [from, to] } }], [a, b], axes, 1, false);
    // never further left, nor lower, than the card it leaves (its border aside)
    expect(way!.points.every((at) => at.x >= a.x - 5 - 1e-6 && at.y >= a.y - 3 - 1e-6)).toBe(true);
  });
});
