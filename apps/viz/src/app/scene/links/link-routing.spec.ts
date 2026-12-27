import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../graph/model/graph-node';
import { KEY_TARGETS, encodeKeys } from '../../graph/model/table-keys';
import { ClusterEnd } from '../clusters/cluster-ends';
import { linkPolyline } from './link-orthogonal';
import { crossesBox } from '../../layout/clusters/operations/segment-box';
import { type Route } from './link-routing-model';
import { routeBends } from './link-bends';
import { routeShapes } from './link-shapes';
import { LinkRouter, MOST_AVOIDING_IN_SPACE } from './link-router';
import { DEFAULT_CURVE, linkCurve } from './link-span';
import { card } from '../../../testing/fixtures';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };


/** The least distance from the middle of `box` to the curve of the link, bent by `bend`, along the vertical. */
function clears(source: GraphNode, target: GraphNode, bend: number, box: GraphNode): boolean {
  const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  linkCurve(source, target, axes, 1, curve, true, bend);
  const extent = box.meshes!.cardExtent!()!;
  const points = curve.getPoints(64);
  return points.slice(1).every((point, index) => !crossesBox(points[index].x, points[index].y, point.x, point.y, { x: box.x, y: box.y, halfWidth: extent.width / 2, halfHeight: extent.height / 2 }, 0));
}

describe('crossesBox', () => {
  it('tells a piece crossing a box from one passing by', () => {
    const box = { x: 0, y: 0, halfWidth: 2, halfHeight: 1 };
    expect(crossesBox(-5, 0, 5, 0, box, 0)).toBe(true);
    expect(crossesBox(-5, 2, 5, 2, box, 0)).toBe(false);
    expect(crossesBox(-5, 2, 5, 2, box, 1.5)).toBe(true);
    expect(crossesBox(-5, 0, -3, 0, box, 0)).toBe(false);
  });
});

describe('routeBends', () => {
  it('leaves straight a link with nothing in its way', () => {
    const [a, b, aside] = [card('a', 0), card('b', 60), card('c', 30, 40)];
    expect([...routeBends([{ source: a, target: b }], [a, b, aside], axes, 1)]).toEqual([0]);
  });

  it('bends a curved link around a cluster frame in its way', () => {
    const [a, b] = [card('a', 0), card('b', 60)];
    const frame = new ClusterEnd('other');
    frame.place({ x: 30, y: 0, z: 0 }, 12, 12);
    const bends = routeBends([{ source: a, target: b }], [a, b, frame.node], axes, 1, DEFAULT_CURVE);
    expect(clears(a, b, bends[0], frame.node)).toBe(true);
  });

  it('bends a link around a card in its way, by no more than it takes', () => {
    const [a, b, between] = [card('a', 0), card('b', 80), card('c', 40)];
    expect(clears(a, b, 0, between)).toBe(false);
    const [bend] = routeBends([{ source: a, target: b }], [a, b, between], axes, 1);
    expect(bend).not.toBe(0);
    expect(clears(a, b, bend, between)).toBe(true);
    // the card is 6 high: half of it and some room, not much more
    expect(Math.abs(bend)).toBeLessThan(15);
  });

  it('sets the links joining the same two tables apart, either way', () => {
    const [a, b] = [card('a', 0), card('b', 60)];
    const bends = routeBends(
      [
        { source: a, target: b },
        { source: b, target: a },
      ],
      [a, b],
      axes,
      1,
    );
    expect(bends[0]).not.toBe(0);
    // the left of a link going back is the right of the other: same number, they bulge to opposite sides
    expect(bends[1]).toBeCloseTo(bends[0]);
    const curves = [[a, b, bends[0]], [b, a, bends[1]]].map(([source, target, bend]) => {
      const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
      linkCurve(source as GraphNode, target as GraphNode, axes, 1, curve, true, bend as number);
      return curve.getPoint(0.5);
    });
    expect(Math.sign(curves[0].y)).toBe(-Math.sign(curves[1].y));
  });
});

describe('opposite links on one card', () => {
  it('do not end and start at the same point of its border', () => {
    const [middle, left, right] = [card('x', 0, 0), card('a', -100, 100), card('b', 100, 100)];
    const links = [
      { source: left, target: middle, relation: 'r' },
      { source: middle, target: right, relation: 'r' },
    ];
    const shapes = routeShapes(links as never, [middle, left, right], axes, 1);
    const points = Array.from({ length: 16 }, () => new THREE.Vector3());
    const inCount = linkPolyline(points, left, middle, axes, 1, shapes[0]);
    const atEnd = { ...points[inCount - 1] };
    linkPolyline(points, middle, right, axes, 1, shapes[1]);
    const atStart = { ...points[0] };

    expect(Math.hypot(atEnd.x - atStart.x, atEnd.y - atStart.y)).toBeGreaterThan(1);
  });
});

describe('LinkRouter', () => {
  it('keeps the orthogonal shapes while the view turns', () => {
    const [source, target] = [card('a', 0, 0, 10, 6), card('b', 80, 0, 10, 6)];
    const route: Route = { bend: 0, target: 0 };
    const router = new LinkRouter();
    router.set([{ source, target, route }], [source, target], 1, { ...DEFAULT_CURVE, straight: false, orthogonal: true });
    router.update(axes, 0);
    const shape = route.shape;
    expect(shape).toBeDefined();

    const turned = { right: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) };
    router.update(turned, 1000);
    expect(route.shape).toBe(shape);
  });

  it('keeps the routed points in the scene while the view turns', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 80, 60, 10, 30)];
    const route: Route = { bend: 0, target: 0 };
    const router = new LinkRouter();
    router.set([{ source, target, route }], [source, target], 1, { ...DEFAULT_CURVE, straight: false, orthogonal: true });
    router.update(axes, 0);
    const points = route.points?.map((point) => point.clone());
    expect(points?.length).toBeGreaterThan(2);

    const turned = { right: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) };
    router.update(turned, 1000);
    expect(route.points).toEqual(points);
  });
});

describe('a link and the card it leaves', () => {
  it('heads out of the card from the row of its key, and does not run back over it, when the table it leads to is above', () => {
    const source = card('s', 0, 0, 10, 6);
    source.meshes = { ...source.meshes!, rowOffset: () => -2 };
    source.write(KEY_TARGETS, encodeKeys([{ target: 't', columns: ['s/t_id'], inferred: true }]));
    const target = card('t', -3, 40);
    const [bend] = routeBends([{ source, target }], [source, target], axes, 1);
    const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
    linkCurve(source, target, axes, 1, curve, true, bend);
    const inside = curve.getPoints(32).slice(1, -1).filter((point) => Math.abs(point.x) < 5 - 1e-6 && Math.abs(point.y) < 3 - 1e-6);
    expect(inside).toEqual([]);
  });
});

describe('routeBends, styled', () => {
  it('leaves the links over the cards when no detour is allowed', () => {
    const [a, b, between] = [card('a', 0), card('b', 80), card('c', 40)];
    expect([...routeBends([{ source: a, target: b }], [a, b, between], axes, 1, { ...DEFAULT_CURVE, detour: 0 })]).toEqual([0]);
  });

  it('bends a link in an S when an arc cannot clear the cards, and tells it', () => {
    // a tall card under the way near its start, one over it near its end: an arc clears one or the other, not both
    const [a, b] = [card('a', 0), card('b', 120)];
    const [low, high] = [card('l', 35, -9, 10, 22), card('h', 85, 9, 10, 22)];
    const style = { ...DEFAULT_CURVE, detour: 0.15 };
    const twists = new Float64Array(1);
    const [bend] = routeBends([{ source: a, target: b }], [a, b, low, high], axes, 1, { ...style, twists: true }, twists);
    expect(twists[0]).not.toBe(0);
    const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
    linkCurve(a, b, axes, 1, curve, true, bend, twists[0], style);
    const points = curve.getPoints(64);
    for (const box of [low, high]) {
      const extent = box.meshes!.cardExtent!()!;
      expect(points.slice(1).some((point, index) => crossesBox(points[index].x, points[index].y, point.x, point.y, { x: box.x, y: box.y, halfWidth: extent.width / 2, halfHeight: extent.height / 2 }, 0))).toBe(false);
    }
  });
});

describe('LinkRouter in space', () => {
  it('goes round the cards of a small graph, and no longer of a large one', () => {
    const bent = (count: number, flat: boolean): boolean => {
      const [a, b, between] = [card('a', 0), card('b', 80), card('c', 40)];
      const links = Array.from({ length: count }, () => ({ source: a, target: b, route: { bend: 0, target: 0 } as Route }));
      const router = new LinkRouter();
      router.set([links[0], ...links.slice(1).map((link) => ({ ...link, source: card('far', 0, 500), target: card('off', 80, 500) }))], [a, b, between], 1, DEFAULT_CURVE, flat);
      router.update(axes, 0);
      return links[0].route.target !== 0 || !!links[0].route.gathered;
    };

    expect(bent(1, false)).toBe(true);
    expect(bent(MOST_AVOIDING_IN_SPACE + 1, false)).toBe(false);
    expect(bent(MOST_AVOIDING_IN_SPACE + 1, true)).toBe(true);
  });
});
