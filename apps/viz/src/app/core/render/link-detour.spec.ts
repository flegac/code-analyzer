import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { crossesBox } from '../cluster/segment-box';
import { GraphNode } from '../graph/graph-node';
import { type Blocker, roundCorners, shortestWay } from './link-detour';
import { LinkRouter } from './link-router';
import { type Route } from './link-routing';
import { DEFAULT_CURVE, linkCurve } from './link-span';

type Point = { x: number; y: number };
const length = (way: readonly Point[]): number => way.slice(1).reduce((sum, at, index) => sum + Math.hypot(at.x - way[index].x, at.y - way[index].y), 0);
const crosses = (way: readonly Point[], blockers: readonly Blocker[]): boolean =>
  way.slice(1).some((at, index) => blockers.some((blocker) => crossesBox(way[index].x, way[index].y, at.x, at.y, blocker, 0)));
/** The sharpest turn from a piece of a way to the next, in degrees. */
const sharpest = (way: readonly Point[]): number =>
  Math.max(
    0,
    ...way.slice(2).map((at, index) => {
      const [a, b, c] = [way[index], way[index + 1], at];
      const turn = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
      return (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180) / Math.PI;
    }),
  );

describe('shortestWay', () => {
  it('runs straight when nothing is in its way', () => {
    expect(shortestWay({ x: 0, y: 0 }, { x: 100, y: 0 }, [{ x: 50, y: 40, halfWidth: 10, halfHeight: 10 }], 2, 4)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });

  it('goes round a wall in its way by its nearer end, turning at its corners only', () => {
    // a wall across the way, reaching further down than up: the way goes over it
    const wall = { x: 50, y: -10, halfWidth: 5, halfHeight: 30 };
    const way = shortestWay({ x: 0, y: 0 }, { x: 100, y: 0 }, [wall], 2, 4)!;
    expect(crosses(way, [wall])).toBe(false);
    expect(way.length).toBe(4);
    expect(way[1].y).toBeGreaterThan(wall.y + wall.halfHeight);
    expect(way[2].y).toBeGreaterThan(wall.y + wall.halfHeight);
  });

  it('weaves between two cards, as short as it can be', () => {
    const blockers = [{ x: 30, y: 5, halfWidth: 5, halfHeight: 20 }, { x: 70, y: -5, halfWidth: 5, halfHeight: 20 }];
    const way = shortestWay({ x: 0, y: 0 }, { x: 100, y: 0 }, blockers, 2, 4)!;
    expect(crosses(way, blockers)).toBe(false);
    // under the first, over the second: barely longer than the straight way
    expect(length(way)).toBeLessThan(140);
  });

  it('leaves and reaches cards straight across their sides', () => {
    const way = shortestWay({ x: 0, y: 0 }, { x: 100, y: -50 }, [], 2, 4, { x: 0, y: -1 }, { x: 0, y: 1 })!;
    expect(way[1]).toEqual({ x: 0, y: -4 });
    expect(way[way.length - 2]).toEqual({ x: 100, y: -46 });
  });
});

describe('roundCorners', () => {
  it('rounds every corner into an arc: no sharp turn left, the ends kept', () => {
    const way = roundCorners([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 50 }], 10, 5);
    expect(way[0]).toEqual({ x: 0, y: 0 });
    expect(way[way.length - 1]).toEqual({ x: 100, y: 50 });
    expect(sharpest(way)).toBeLessThan(15);
  });

  it('cuts a corner by no more than the room kept round it', () => {
    const corner = { x: 50, y: 0 };
    const way = roundCorners([{ x: 0, y: 0 }, corner, { x: 50, y: 50 }], 40, 3);
    const nearest = Math.min(...way.map((at) => Math.hypot(at.x - corner.x, at.y - corner.y)));
    // (the arc reaches 3 from the corner at its middle; its points are a step apart)
    expect(nearest).toBeLessThanOrEqual(3.2);
    expect(nearest).toBeGreaterThan(0.5);
  });
});

/** A card 12 by 8 at (`x`, `y`). */
const card = (id: string, x: number, y: number): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width: 12, height: 8 }), rowOffset: () => null };
  return node;
};
const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

describe('the curved links of a graph of cards, routed', () => {
  it('cross no card they do not join, going round them by the shortest way, smooth', () => {
    let [crossed, links] = [0, 0];
    for (let seed = 1; seed <= 3; seed++) {
      let state = seed;
      const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
      // a grid of cards, a few missing, and links across it
      const cards: GraphNode[] = [];
      for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) if (random() < 0.9) cards.push(card(`c${i}_${j}`, i * 30 + (random() - 0.5) * 10, j * 22 + (random() - 0.5) * 8));
      const shown = Array.from({ length: 150 }, () => {
        const target = cards[Math.floor(random() * cards.length)];
        const source = cards[(cards.indexOf(target) + 1 + Math.floor(random() * (cards.length - 1))) % cards.length];
        return { source, target, route: { bend: 0, target: 0 } as Route };
      });
      const router = new LinkRouter();
      router.set(shown, cards, 1, { ...DEFAULT_CURVE, bundle: 0 });
      for (let now = 0; now < 3000; now += 16) router.update(axes, now);
      const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
      for (const { source, target, route } of shown) {
        let points: THREE.Vector3[];
        if (route.gathered) points = route.gathered.points;
        else {
          linkCurve(source, target, axes, 1, curve, true, route.bend, route.twist ?? 0, DEFAULT_CURVE, route.slots, route.side);
          points = curve.getPoints(32);
        }
        links++;
        const others = cards.filter((other) => other !== source && other !== target).map((other) => ({ x: other.x, y: other.y, halfWidth: 6, halfHeight: 4 }));
        if (crosses(points, others)) crossed++;
        // and never a sharp turn on the way round
        if (route.gathered) expect(sharpest(points)).toBeLessThan(25);
      }
    }
    // 621 links of 1500 crossed a card when they could only bend, in one arc, one way or the other
    expect(crossed / links).toBeLessThan(0.02);
  });
});

describe('the router, when the links change', () => {
  it('goes on drawing when other links come in while ways round are still being worked out for the last ones', () => {
    let state = 5;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const cards: GraphNode[] = [];
    for (let i = 0; i < 20; i++) for (let j = 0; j < 20; j++) cards.push(card(`c${i}_${j}`, i * 30 + (random() - 0.5) * 10, j * 22 + (random() - 0.5) * 8));
    const links = (count: number) =>
      Array.from({ length: count }, () => {
        const target = cards[Math.floor(random() * cards.length)];
        const source = cards[(cards.indexOf(target) + 1 + Math.floor(random() * (cards.length - 1))) % cards.length];
        return { source, target, route: { bend: 0, target: 0 } as Route };
      });
    const router = new LinkRouter();
    router.set(links(800), cards, 1, { ...DEFAULT_CURVE, bundle: 0 });
    router.update(axes, 0);
    // another view, with far fewer links, before the ways round the last ones are all found
    const fewer = links(10);
    router.set(fewer, cards, 1, { ...DEFAULT_CURVE, bundle: 0 });
    expect(() => {
      for (let now = 16; now < 400; now += 16) router.update(axes, now);
    }).not.toThrow();
    // routed at once, each in the way worked out for it
    for (const { source, target, route } of fewer) {
      if (!route.gathered) continue;
      const [first, last] = [route.gathered.points[0], route.gathered.points[route.gathered.points.length - 1]];
      expect(Math.hypot(first.x - source.x, first.y - source.y)).toBeLessThan(10);
      expect(Math.hypot(last.x - target.x, last.y - target.y)).toBeLessThan(10);
    }
  });
});
