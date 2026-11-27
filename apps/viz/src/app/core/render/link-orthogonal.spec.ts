import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { crossesBox } from '../cluster/segment-box';
import { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, encodeKeys } from '../graph/table-keys';
import { VAULT_ATTRIBUTE } from '../graph/vault';
import { ClusterEnd } from './cluster-ends';
import { MAX_ORTHO_POINTS, ORTHO_STUB, type OrthoShape, type Port, followPolyline, jointCandidates, linkPolyline, linkPorts, linkPortsOn, linkShapes, orthoPoints, validJoint } from './link-orthogonal';
import { routeShapes } from './link-routing';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

const card = (id: string, x: number, y = 0, width = 10, height = 6): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width, height }) };
  return node;
};

const port = (): Port => ({ at: new THREE.Vector3(), x: 0, y: 0, sx: 0, sy: 0, sided: false, low: 0, high: 0 });

const portsOf = (source: GraphNode, target: GraphNode): [Port, Port] => {
  const [a, b] = [port(), port()];
  linkPorts(source, target, axes, 1, a, b);
  return [a, b];
};

const pointsOf = (source: GraphNode, target: GraphNode, index = 0): { xs: number[]; ys: number[]; count: number } => {
  const [a, b] = portsOf(source, target);
  const xs: number[] = [];
  const ys: number[] = [];
  return { xs, ys, count: orthoPoints(xs, ys, a, b, 1, linkShapes(a, b, 1)[index]) };
};

const bends = ({ count }: { count: number }): number => count - 2;

const allRightAngled = ({ xs, ys, count }: { xs: number[]; ys: number[]; count: number }): boolean => {
  for (let at = 0; at + 1 < count; at++) if (Math.abs(xs[at] - xs[at + 1]) > 1e-9 && Math.abs(ys[at] - ys[at + 1]) > 1e-9) return false;
  return true;
};

describe('linkPorts', () => {
  it('meets the side of each card that faces the other, and knows how far it may slide along it', () => {
    const [from, to] = portsOf(card('a', 0), card('b', 60, 2));

    expect(from.x).toBeCloseTo(5);
    expect(from.sx).toBe(1);
    expect(to.x).toBeCloseTo(55);
    expect(to.sx).toBe(-1);
    expect(from.sided && to.sided).toBe(true);
    // a card 6 high keeps its ports clear of the corners
    expect(from.low).toBeGreaterThan(-3);
    expect(from.high).toBeLessThan(3);
  });
});

describe('linkShapes', () => {
  it('lines the ends up on a common height, clear of the corners', () => {
    const [source, target] = [card('a', 0, 2), card('b', 60, 0)];
    const [a, b] = portsOf(source, target);
    const [straight] = linkShapes(a, b, 1);
    const path = pointsOf(source, target);

    expect(straight.kind).toBe('straight');
    // the two ports meet on the same line already, inside the 20% kept clear at each corner
    expect(Math.abs(straight.slideA)).toBeLessThan(0.1);
    expect(Math.abs(straight.slideB)).toBeLessThan(0.1);
    expect(bends(path)).toBe(0);
    expect(path.ys[0]).toBeCloseTo(path.ys[path.count - 1]);
  });

  it('goes straight across the facing sides when their span overlaps', () => {
    const [source, target] = [card('a', 0, 0, 10, 10), card('b', 60, 10, 40, 4)];
    const [a, b] = portsOf(source, target);
    const shapes = linkShapes(a, b, 1);
    const path = pointsOf(source, target);

    expect(a.sx).toBe(1);
    expect(b.sx).toBe(-1);
    expect(shapes[0].kind).toBe('joint');
    expect(allRightAngled(path)).toBe(true);
    expect(bends(path)).toBe(2);
    expect(path.xs[1]).toBeGreaterThan(path.xs[0]);
  });

  it('offers a middle line, with a stub from each card, when the sides do not overlap', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 60, 40, 10, 30)];
    const [a, b] = portsOf(source, target);
    const shapes = linkShapes(a, b, 1);
    const [low, high] = [Math.max(a.low, b.low), Math.min(a.high, b.high)];

    expect(low).toBeGreaterThan(high);
    expect(shapes.some((shape) => shape.kind === 'joint')).toBe(true);
    expect(shapes.every((shape) => shape.kind !== 'straight')).toBe(true);
  });
});

describe('orthoPoints', () => {
  it('runs along horizontal and vertical lines only, out of the side it leaves and into the side it reaches', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 60, 40, 10, 30)];
    const path = pointsOf(source, target);

    expect(allRightAngled(path)).toBe(true);
    expect(path.xs[1]).toBeGreaterThan(path.xs[0]);
    expect(path.xs[path.count - 2]).toBeLessThan(path.xs[path.count - 1]);
  });

  it('keeps a turn from an older view between the cards it joins, without rerouting', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 120, 60, 10, 30)];
    const [a, b] = portsOf(source, target);
    const stale: OrthoShape = { kind: 'joint', slideA: 0, slideB: 0, joint: 1000, stub: ORTHO_STUB };
    const path = { xs: [] as number[], ys: [] as number[], count: 0 };
    path.count = orthoPoints(path.xs, path.ys, a, b, 1, stale);

    expect(Math.max(...path.xs)).toBeLessThanOrEqual(b.x + ORTHO_STUB + 1e-9);
    expect(Math.min(...path.xs)).toBeGreaterThanOrEqual(a.x - ORTHO_STUB - 1e-9);
    expect(allRightAngled(path)).toBe(true);
  });
});

describe('jointCandidates', () => {
  it('keeps a stub from each card it joins, so the middle line never runs along a side', () => {
    const [a, b] = portsOf(card('a', 0), card('b', 60, 0));
    for (const joint of jointCandidates(a, b, 1)) {
      expect(joint - a.x).toBeGreaterThanOrEqual(ORTHO_STUB - 1e-9);
      expect(b.x - joint).toBeGreaterThanOrEqual(ORTHO_STUB - 1e-9);
    }
  });

  it('pushes the way out of a card further when the view leaves room for it', () => {
    const [a, b] = portsOf(card('a', 0), card('b', 60, 0));
    const near = jointCandidates(a, b, 1);
    const far = jointCandidates(a, b, 1, 6);
    expect(Math.min(...far.map((joint) => joint - a.x))).toBeGreaterThan(5.9);
    expect(Math.min(...near.map((joint) => joint - a.x))).toBeLessThan(4);
    for (const shape of linkShapes(a, b, 1, 6)) expect(shape.stub === undefined || shape.stub === 6).toBe(true);
  });

  it('refuses a middle line beyond the card the link reaches', () => {
    const [a, b] = portsOf(card('a', 0, 0, 10, 6), card('b', 30, 120, 10, 4));
    // the source leaves from the top while the target is reached from below: only the source side limits the line
    expect(a.sy).toBe(1);
    expect(b.sy).toBe(-1);
    expect(validJoint(a, b, b.y + 40, ORTHO_STUB)).toBe(false);
    expect(validJoint(a, b, (a.y + b.y) / 2, ORTHO_STUB)).toBe(true);
  });
});

describe('linkPolyline', () => {
  const points = () => Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());

  it('ends exactly on the border of the card it reaches, wherever along its side it slid', () => {
    const [source, target] = [card('a', 0, 2), card('b', 60, 0)];
    const [a, b] = portsOf(source, target);
    const shape = linkShapes(a, b, 1)[0];
    const into = points();
    const count = linkPolyline(into, source, target, axes, 1, shape);

    expect(into[0].x).toBeCloseTo(5);
    expect(into[count - 1].x).toBeCloseTo(55);
    expect(into[count - 1].y).toBeCloseTo(b.y + shape.slideB);
  });

  it('turns the corners as arcs, keeping the last piece straight across the side', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 60, 40, 10, 30)];
    const [a, b] = portsOf(source, target);
    const into = points();
    const count = linkPolyline(into, source, target, axes, 1, linkShapes(a, b, 1)[0]);
    const square = pointsOf(source, target);

    expect(count).toBeGreaterThan(square.count);
    // a corner cut as an arc is not a right angle any more
    expect(allRightAngled({ xs: into.map((one) => one.x), ys: into.map((one) => one.y), count })).toBe(false);
    // but it still leaves and reaches across the sides
    expect(into[1].x).toBeGreaterThan(into[0].x);
    expect(Math.abs(into[count - 1].y - into[count - 2].y)).toBeLessThan(1e-9);
    expect(into[count - 1].x).toBeGreaterThan(into[count - 2].x);
  });
});

describe('followPolyline', () => {
  it('keeps the bends of a routed way but puts its ends back on the cards', () => {
    const routed = [new THREE.Vector3(0, 0, 0), new THREE.Vector3(50, 30, 0), new THREE.Vector3(100, 0, 0)];
    const fresh = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(101, 0, 0)];
    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());

    expect(followPolyline(fresh, fresh.length, routed, into)).toBe(3);
    expect(into[0].x).toBe(1);
    expect(into[1].x).toBe(50);
    expect(into[2].x).toBe(101);
  });
});

describe('routeShapes', () => {
  it('draws a straight line between two cards on a common height, with no bend at all', () => {
    const [source, target] = [card('a', 0, 2), card('b', 120, 0)];
    const [shape] = routeShapes([{ source, target }], [source, target], axes, 1);

    expect(shape?.kind).toBe('straight');
  });

  it('keeps the middle line clear of a card in the way', () => {
    const [source, target, between] = [card('a', 0, 40), card('b', 120, 0), card('c', 10, 20, 10, 6)];
    const [shape] = routeShapes([{ source, target }], [source, target, between], axes, 1);
    const [a, b] = portsOf(source, target);
    const path = { xs: [] as number[], ys: [] as number[], count: 0 };
    path.count = orthoPoints(path.xs, path.ys, a, b, 1, shape!);

    expect(allRightAngled(path)).toBe(true);
    for (let at = 0; at + 1 < path.count; at++) {
      expect(crossesBox(path.xs[at], path.ys[at], path.xs[at + 1], path.ys[at + 1], { x: 10, y: 20, halfWidth: 5, halfHeight: 3 }, 0)).toBe(false);
    }
  });

  it('keeps the departure of links from one card and parts their ways', () => {
    const [source, above, below] = [card('s', 0, 0, 10, 6), card('up', 60, 40, 10, 30), card('down', 60, -40, 10, 30)];
    source.meshes = { ...source.meshes!, rowOffset: () => 0 };
    source.write(KEY_TARGETS, encodeKeys([
      { target: 'up', columns: ['s/up_id'], inferred: true },
      { target: 'down', columns: ['s/down_id'], inferred: true },
    ]));
    const links = [{ source, target: above }, { source, target: below }];
    const shapes = routeShapes(links, [source, above, below], axes, 1);

    expect(shapes.map((shape) => shape?.kind)).toEqual(['joint', 'joint']);
    expect(shapes[0]!.slideA).toBe(shapes[1]!.slideA);
    // they share the way out, but turn apart instead of running over each other
    expect(Math.abs(shapes[0]!.joint - shapes[1]!.joint)).toBeGreaterThan(0.5);
  });

  it('uses the room the cards leave between their runs', () => {
    const [source, above, below] = [card('s', 0, 0, 10, 200), card('up', 60, 1.5, 2, 200), card('down', 60, -1.5, 2, 200)];
    const links = [{ source, target: above }, { source, target: below }];
    const shapes = routeShapes(links, [source, above, below], axes, 1);
    expect(shapes.every((shape) => shape !== null)).toBe(true);
    const lines = links.map((_, at) => shapes[at]!.kind === 'joint' ? shapes[at]!.joint : portsOf(links[at].source, links[at].target)[0].y + shapes[at]!.slideA);
    expect(Math.abs(lines[0] - lines[1])).toBeGreaterThan(2.5);
    // wherever the runs go, neither end lands in the 20% kept clear at a corner of its card
    for (const link of links) for (const [a, b] of [portsOf(link.source, link.target)]) {
      expect(a.y).toBeGreaterThanOrEqual(a.low - 1e-6);
      expect(a.y).toBeLessThanOrEqual(a.high + 1e-6);
      expect(b.y).toBeGreaterThanOrEqual(b.low - 1e-6);
      expect(b.y).toBeLessThanOrEqual(b.high + 1e-6);
    }
  });

  it('keeps the same simple shape when the cards leave no room to move the runs apart', () => {
    const [source, above, below] = [card('s', 0, 0, 10, 4), card('up', 60, 1.5, 2, 2), card('down', 60, -1.5, 2, 2)];
    const shapes = routeShapes([{ source, target: above }, { source, target: below }], [source, above, below], axes, 1);

    expect(shapes.map((shape) => shape?.kind)).toEqual(['straight', 'straight']);
    expect(shapes.every((shape) => shape !== null)).toBe(true);
  });

  it('keeps the turns of long links to the same card close, but in separate lanes', () => {
    const [a, b, c] = [card('a', 0, 0, 10, 30), card('b', 0, -40, 10, 30), card('c', 0, 40, 10, 30)];
    const [t, other] = [card('t', 60, 50, 10, 30), card('u', 60, -50, 10, 30)];
    const shapes = routeShapes([{ source: a, target: t }, { source: b, target: t }, { source: c, target: other }], [a, b, c, t, other], axes, 1);

    expect(shapes.every((shape) => shape?.kind === 'joint')).toBe(true);
    // the two long links to the same card turn near one another but never share a run; the other turns apart
    expect(Math.abs(shapes[0]!.joint - shapes[1]!.joint)).toBeGreaterThan(0.5);
    expect(Math.abs(shapes[0]!.joint - shapes[1]!.joint)).toBeLessThan(40);
    expect(Math.abs(shapes[2]!.joint - shapes[0]!.joint)).toBeGreaterThan(0.5);
  });

  it('keeps the first turn well clear of the card it leaves', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 60, 60, 10, 30)];
    const [shape] = routeShapes([{ source, target }], [source, target], axes, 1);
    const exit = portsOf(source, target)[0].x;

    expect(shape?.kind).toBe('joint');
    expect(shape!.joint - exit).toBeGreaterThan(10);
  });

  it('keeps the middle line near the middle of the way, not against an end', () => {
    const [source, target] = [card('a', 0, 0, 10, 30), card('b', 120, 60, 10, 30)];
    const [shape] = routeShapes([{ source, target }], [source, target], axes, 1);
    const [exit, far] = portsOf(source, target).map((port) => port.x);

    expect(shape?.kind).toBe('joint');
    expect(shape!.joint).toBeGreaterThan(exit + (far - exit) * 0.25);
    expect(shape!.joint).toBeLessThan(exit + (far - exit) * 0.75);
  });

  it('turns past a wide card rather than crossing it, with no extra bend', () => {
    const [source, target, wide] = [card('a', 0, 0, 10, 6), card('b', 120, 60, 10, 6), card('wide', 52.5, 30, 95, 20)];
    const [shape] = routeShapes([{ source, target }], [source, target, wide], axes, 1);
    expect(shape?.kind).toBe('joint');
    const [a, b] = portsOf(source, target);
    const path = { xs: [] as number[], ys: [] as number[], count: 0 };
    path.count = orthoPoints(path.xs, path.ys, a, b, 1, shape!);
    expect(bends(path)).toBe(2);
    for (let at = 0; at + 1 < path.count; at++) {
      expect(crossesBox(path.xs[at], path.ys[at], path.xs[at + 1], path.ys[at + 1], { x: 52.5, y: 30, halfWidth: 47.5, halfHeight: 10 }, 0)).toBe(false);
    }
  });

  it('never runs a link past the cards it joins, even around one wider than their span', () => {
    const [source, target, wide] = [card('a', 0, 0, 10, 6), card('b', 120, 60, 10, 6), card('wide', 60, 30, 200, 4)];
    const [shape] = routeShapes([{ source, target }], [source, target, wide], axes, 1);
    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
    const count = linkPolyline(into, source, target, axes, 1, shape);

    // the wide card reaches x=160, well past the target at x=120: the link must not go there to come back
    for (let at = 0; at < count; at++) {
      expect(into[at].x).toBeGreaterThanOrEqual(-5 - ORTHO_STUB - 1e-9);
      expect(into[at].x).toBeLessThanOrEqual(125 + ORTHO_STUB + 1e-9);
    }
  });

  it('clears a card beside the target without running past the cards it joins', () => {
    const [source, target, beside] = [card('a', 0, 0, 10, 6), card('b', 120, 60, 10, 30), card('c', 105, 58, 6, 6)];
    const [shape] = routeShapes([{ source, target }], [source, target, beside], axes, 1);
    expect(shape?.kind).toBe('joint');
    expect(shape!.slideA).toBe(0);
    const [a, b] = portsOf(source, target);
    const path = { xs: [] as number[], ys: [] as number[], count: 0 };
    path.count = orthoPoints(path.xs, path.ys, a, b, 1, shape!);
    expect(bends(path)).toBe(2);
    for (let at = 0; at + 1 < path.count; at++) {
      expect(crossesBox(path.xs[at], path.ys[at], path.xs[at + 1], path.ys[at + 1], { x: 105, y: 58, halfWidth: 3, halfHeight: 3 }, 0)).toBe(false);
    }
  });

  it('keeps the turns apart when the links are not the same relation', () => {
    const [a, b, t] = [card('a', 0, 0, 10, 30), card('b', 0, -40, 10, 30), card('t', 60, 50, 10, 30)];
    const shapes = routeShapes(
      [{ source: a, target: t, relation: 'declared' }, { source: b, target: t, relation: 'inferred' }],
      [a, b, t],
      axes,
      1,
    );

    expect(shapes.every((shape) => shape?.kind === 'joint')).toBe(true);
    expect(Math.abs(shapes[0]!.joint - shapes[1]!.joint)).toBeGreaterThan(0.5);
  });

  it('leaves by another side rather than cross a card, even when a straight run is possible', () => {
    const [source, target, between] = [card('a', 0, 0, 10, 6), card('b', 120, 0, 10, 6), card('c', 60, 0, 10, 6)];
    const [shape] = routeShapes([{ source, target }], [source, target, between], axes, 1);

    expect(shape?.kind).not.toBe('straight');
    expect(shape?.fromSide).toBeDefined();
    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
    const count = linkPolyline(into, source, target, axes, 1, shape);
    for (let at = 0; at + 1 < count; at++) {
      expect(crossesBox(into[at].x, into[at].y, into[at + 1].x, into[at + 1].y, { x: 60, y: 0, halfWidth: 5, halfHeight: 3 }, 0)).toBe(false);
    }
  });

  it('leaves a link that meets no card straight', () => {
    const [a, b] = [new GraphNode('a'), new GraphNode('b')];
    Object.assign(a, { x: 0, y: 0, z: 0 });
    Object.assign(b, { x: 20, y: 10, z: 0 });
    a.write('radius', 1);
    b.write('radius', 1);

    expect(routeShapes([{ source: a, target: b }], [a, b], axes, 1)).toEqual([null]);
  });

  it('leaves a link between two plain nodes straight, even among the cards of a model', () => {
    const [a, b] = [new GraphNode('a'), new GraphNode('b')];
    Object.assign(a, { x: -60, y: 0, z: 0 });
    Object.assign(b, { x: 60, y: 0, z: 0 });
    a.write('radius', 1);
    b.write('radius', 1);
    const shapes = routeShapes([{ source: a, target: b }], [a, b, card('c', 0, 40)], axes, 1);

    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
    expect(shapes).toEqual([null]);
    expect(linkPolyline(into, a, b, axes, 1, shapes[0])).toBe(2);
  });

  it('goes round a card standing well off the straight run, by switching borders', () => {
    const source = card('s', 0, 0, 10, 6);
    const target = card('t', -60, -2, 10, 6);
    const low = card('low', -30, -5, 8, 10);
    const [shape] = routeShapes([{ source, target }], [source, target, low], axes, 1);
    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
    const count = linkPolyline(into, source, target, axes, 1, shape);

    expect(shape).not.toBeNull();
    for (let at = 0; at + 1 < count; at++) {
      expect(crossesBox(into[at].x, into[at].y, into[at + 1].x, into[at + 1].y, { x: -30, y: -5, halfWidth: 4, halfHeight: 5 }, 0)).toBe(false);
    }
  });

  it('keeps a link between other clusters outside a frame', () => {
    const end = new ClusterEnd('f');
    end.place({ x: 0, y: 0, z: 0 }, 20, 10);
    const [source, target] = [card('s', -60, 0), card('t', 60, 0)];
    const [shape] = routeShapes([{ source, target }], [source, target, end.node], axes, 1);
    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
    const count = linkPolyline(into, source, target, axes, 1, shape);

    expect(count).toBeGreaterThan(2);
    for (let at = 0; at + 1 < count; at++) {
      expect(crossesBox(into[at].x, into[at].y, into[at + 1].x, into[at + 1].y, { x: 0, y: 0, halfWidth: 10, halfHeight: 5 }, 0)).toBe(false);
    }
  });

  it('lets a link with an end inside a frame cross its border', () => {
    const end = new ClusterEnd('f');
    end.place({ x: 0, y: 0, z: 0 }, 20, 10);
    const [inside, outside] = [card('in', 0, 0, 4, 4), card('out', 60, 0)];
    const [shape] = routeShapes([{ source: inside, target: outside }], [inside, outside, end.node], axes, 1);

    expect(shape?.kind).toBe('straight');
  });

  it('draws a vault satellite straight to the hub it describes, even though it holds its key', () => {
    const sat = card('sat', 0, 20, 10, 6);
    sat.write(VAULT_ATTRIBUTE, 'satellite');
    sat.write(KEY_TARGETS, encodeKeys([{ target: 'hub', columns: ['sat/hub_id'], inferred: true }]));
    sat.meshes = { ...sat.meshes!, rowOffset: () => 2 };
    const hub = card('hub', 0, 0, 10, 6);
    hub.write(VAULT_ATTRIBUTE, 'hub');

    const [shape] = routeShapes([{ source: sat, target: hub }], [sat, hub], axes, 1);
    const into = Array.from({ length: MAX_ORTHO_POINTS }, () => new THREE.Vector3());
    const count = linkPolyline(into, sat, hub, axes, 1, shape);

    expect(shape?.kind).toBe('straight');
    expect(count).toBe(2);
    expect(into[0].x).toBeCloseTo(0);
    expect(into[0].y).toBeLessThan(20);
    expect(into[1].y).toBeGreaterThan(0);
  });
});

describe('links reaching the same side of a card', () => {
  /** Whether two paths cross each other, their ends apart. */
  const crossing = (p: { xs: number[]; ys: number[]; count: number }, q: { xs: number[]; ys: number[]; count: number }): boolean => {
    const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
    for (let i = 0; i + 1 < p.count; i++) {
      for (let j = 0; j + 1 < q.count; j++) {
        const [ax, ay, bx, by, cx, cy, dx, dy] = [p.xs[i], p.ys[i], p.xs[i + 1], p.ys[i + 1], q.xs[j], q.ys[j], q.xs[j + 1], q.ys[j + 1]];
        if (orient(ax, ay, bx, by, cx, cy) * orient(ax, ay, bx, by, dx, dy) < 0 && orient(cx, cy, dx, dy, ax, ay) * orient(cx, cy, dx, dy, bx, by) < 0) return true;
      }
    }
    return false;
  };

  const route = (links: { source: GraphNode; target: GraphNode }[], cards: GraphNode[]) => {
    const shapes = routeShapes(links, cards, axes, 1);
    return links.map(({ source, target }, at) => {
      const [a, b] = portsOf(source, target);
      const xs: number[] = [];
      const ys: number[] = [];
      return { xs, ys, count: orthoPoints(xs, ys, a, b, 1, shapes[at]!) };
    });
  };

  it('are reached in the order they start in, so that none crosses another', () => {
    // two satellites, one a little above the other, of a hub a little higher still: whichever is routed first must not
    // take the place of the other
    const hub = card('hub', 102, 248, 20, 20);
    const [low, high] = [card('low', 6, 227, 20, 15), card('high', 3, 235, 20, 15)];
    for (const satellite of [low, high]) satellite.write(VAULT_ATTRIBUTE, 'satellite');
    hub.write(VAULT_ATTRIBUTE, 'hub');
    for (const links of [[{ source: low, target: hub }, { source: high, target: hub }], [{ source: high, target: hub }, { source: low, target: hub }]]) {
      const [first, second] = route(links, [hub, low, high]);
      expect(crossing(first, second)).toBe(false);
    }
  });
});

describe('links of one relation that reach or leave one card from near each other', () => {
  const joints = (links: { source: GraphNode; target: GraphNode }[], cards: GraphNode[]): number[] => routeShapes(links, cards, axes, 1).flatMap((shape) => (shape?.kind === 'joint' ? [shape.joint] : []));
  const bundled = (lines: number[]): void => {
    expect(lines.length).toBeGreaterThanOrEqual(3);
    // they turn side by side, not apart over the whole way, each on a lane of its own
    expect(Math.max(...lines) - Math.min(...lines)).toBeLessThan(20);
    const sorted = [...lines].sort((p, q) => p - q);
    sorted.slice(1).forEach((line, at) => expect(line - sorted[at]).toBeGreaterThan(2.5));
  };

  it('are brought together before they reach the card, turning near their starts', () => {
    const hub = card('hub', 0, 0, 20, 30);
    const sources = Array.from({ length: 5 }, (_, at) => card(`s${at}`, 200, 60 + at * 12, 20, 10));
    const lines = joints(sources.map((source) => ({ source, target: hub })), [hub, ...sources]);
    bundled(lines);
    expect(Math.min(...lines)).toBeGreaterThan(150);
  });

  it('leave the card together and part near their targets', () => {
    const source = card('src', 0, 0, 20, 30);
    const targets = Array.from({ length: 5 }, (_, at) => card(`t${at}`, 200, 60 + at * 12, 20, 10));
    const lines = joints(targets.map((target) => ({ source, target })), [source, ...targets]);
    bundled(lines);
    expect(Math.min(...lines)).toBeGreaterThan(150);
  });
});
