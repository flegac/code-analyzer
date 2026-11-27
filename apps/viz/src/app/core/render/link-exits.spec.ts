import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { crossesBox } from '../cluster/segment-box';
import { GraphNode } from '../graph/graph-node';
import { type LayerBox, exitPaths } from './link-exits';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

/** A card `width` by `height` whose middle is at (`x`, `y`). */
const card = (id: string, x: number, y: number, width = 10, height = 6): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width, height }), rowOffset: () => null };
  return node;
};

// three layers side by side, 20 apart
const staging: LayerBox = { left: -50, right: 0, top: 60, bottom: -60 };
const raw: LayerBox = { left: 20, right: 70, top: 60, bottom: -60 };
const mart: LayerBox = { left: 90, right: 140, top: 60, bottom: -60 };
const layers = [staging, raw, mart];

/** Whether a way goes through the inside of `box` (a card, or a layer when `layer`). */
const goesThrough = (points: readonly THREE.Vector3[], box: { x: number; y: number; halfWidth: number; halfHeight: number }): boolean =>
  points.some((point, at) => at + 1 < points.length && crossesBox(point.x, point.y, points[at + 1].x, points[at + 1].y, box, 0));
const inside = (layer: LayerBox) => ({ x: (layer.left + layer.right) / 2, y: (layer.top + layer.bottom) / 2, halfWidth: (layer.right - layer.left) / 2 - 1, halfHeight: (layer.top - layer.bottom) / 2 - 1 });

describe('exitPaths', () => {
  it('leaves its layer across the border facing the other, and comes into it across the facing one', () => {
    const [source, target] = [card('stg', -25, 0), card('hub', 45, 0)];
    const [way] = exitPaths([{ source, target, crossing: { from: staging, to: raw, layers } }], [source, target], axes, 1, false);
    const points = way!.points;
    // out of the box of its layer, a little, in the room between the two
    expect(points.some((point) => point.x > staging.right && point.x < raw.left && Math.abs(point.y) < 1)).toBe(true);
    expect(points[0].x).toBeCloseTo(source.x + 5);
    expect(points[points.length - 1].x).toBeCloseTo(target.x - 5);
  });

  for (const orthogonal of [false, true]) {
    it(`goes out of its layer the short way rather than between its cards (${orthogonal ? 'right angles' : 'curves'})`, () => {
      // near the bottom of its layer, a card of the layer between it and the side facing the other layer
      const [source, target] = [card('stg', -38, -50), card('hub', 45, -50)];
      const between = card('between', -15, -50, 20, 14);
      const [way] = exitPaths([{ source, target, crossing: { from: staging, to: raw, layers } }], [source, target, between], axes, 1, orthogonal);
      const points = way!.points;
      expect(goesThrough(points, { x: between.x, y: between.y, halfWidth: 10, halfHeight: 7 })).toBe(false);
      // out across the bottom of its layer
      expect(points.some((point) => point.y < staging.bottom)).toBe(true);
    });

    it(`never goes out across the top of a layer, where its title stands (${orthogonal ? 'right angles' : 'curves'})`, () => {
      // near the top of its layer, the same card in the way: the top would be the short way out, but it is closed
      const [source, target] = [card('stg', -38, 50), card('hub', 45, 50)];
      const between = card('between', -15, 50, 20, 14);
      const [way] = exitPaths([{ source, target, crossing: { from: staging, to: raw, layers } }], [source, target, between], axes, 1, orthogonal);
      expect(way!.points.every((point) => point.y <= staging.top + 1e-6)).toBe(true);
    });
  }

  it('keeps out of the layers it does not join', () => {
    const [source, target] = [card('stg', -25, 0), card('dim', 115, 0)];
    const [way] = exitPaths([{ source, target, crossing: { from: staging, to: mart, layers } }], [source, target], axes, 1, false);
    expect(goesThrough(way!.points, inside(raw))).toBe(false);
  });

  it('leaves the links within a layer, or to no layer, to the router', () => {
    const [source, target] = [card('a', -25, 0), card('b', -25, 30)];
    expect(exitPaths([{ source, target }], [source, target], axes, 1, false)).toEqual([null]);
  });
});

describe('exitPaths, in a data model', () => {
  // two schemas one over the other: the boxes of a data model may be left and entered across their tops
  const lower: LayerBox = { left: 0, right: 60, top: 0, bottom: -60 };
  const upper: LayerBox = { left: 0, right: 60, top: 100, bottom: 40 };

  it('leaves a box across its top towards a box above it, when the boxes allow it', () => {
    const [source, target] = [card('a', 30, -10), card('b', 30, 50)];
    const [way] = exitPaths([{ source, target, crossing: { from: lower, to: upper, layers: [lower, upper], topOpen: true } }], [source, target], axes, 1, false);
    // straight up, through the room between the two
    expect(way!.points.some((point) => point.y > lower.top && point.y < upper.bottom && Math.abs(point.x - 30) < 1)).toBe(true);
  });
});
