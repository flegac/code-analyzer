import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import type { ProjectBlock } from '../cluster/project-block';
import { GraphNode } from '../graph/graph-node';
import { LinkRouter } from './link-router';
import { type Route } from './link-routing';
import { DEFAULT_CURVE } from './link-span';
import { ORTHO_STUB } from './link-orthogonal';
import { crossesBox } from '../cluster/segment-box';
import { type Gather, bundleLinks, bundleWays, carryOver, gatherLines, gatherPaths, relaxBundles } from './link-gather';
import { type GatheredWay, drawnUpTo, gatheredPoint, treeVertices } from './link-gathered-way';
import { arcsAndLine, curve } from './link-turns';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

/** A card `width` by `height` whose middle is at (`x`, `y`). */
const card = (id: string, x: number, y: number, width = 10, height = 6): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width, height }), rowOffset: () => null };
  return node;
};

// a layer from x = -40 to 40, its bottom at y = -20; the links gather at y = -25; a table of the annex under it
const line = { left: -40, right: 40, y: -25 };
const gather = (below: 'source' | 'target'): Gather => ({ key: 'Raw Vault\u0000map', below, door: { at: line.y, sx: 0, sy: -1, low: line.left, high: line.right } });
const upper = [card('hub_a', -30, 10), card('hub_b', 20, 0)];
const map = card('map', 5, -50);
const links = upper.map((hub) => ({ source: map, target: hub, gather: gather('source') }));

const passesBy = (points: readonly THREE.Vector3[], x: number, y: number): boolean => points.some((point) => Math.abs(point.x - x) < 1e-6 && Math.abs(point.y - y) < 1e-6);
/** Where a way crosses the line under the layer: the junction of the layer, which slides along that line as the tree settles. */
const junctionOf = (points: readonly THREE.Vector3[]): { x: number; y: number } => {
  const at = points.find((point) => Math.abs(point.y - line.y) < 1e-6)!;
  expect(at).toBeDefined();
  // under the layer, within its width
  expect(at.x).toBeGreaterThanOrEqual(line.left);
  expect(at.x).toBeLessThanOrEqual(line.right);
  return { x: at.x, y: at.y };
};
/** The points of a way from the junction on, towards the table under the layer. */
const trunkOf = (points: readonly THREE.Vector3[], junction: { x: number; y: number }): THREE.Vector3[] => {
  const at = points.findIndex((point) => Math.abs(point.x - junction.x) < 1e-6 && Math.abs(point.y - junction.y) < 1e-6);
  return points.slice(0, at + 1);
};

describe('gatherPaths', () => {
  for (const orthogonal of [false, true]) {
    it(`gathers the links of a layer to one table on a junction under the layer, then runs them as one (${orthogonal ? 'right angles' : 'curves'})`, () => {
      const ways = gatherPaths(links, [...upper, map], axes, 1, orthogonal).map((way) => way?.points ?? null);
      const junction = junctionOf(ways[0]!);
      for (const way of ways) {
        expect(way).not.toBeNull();
        expect(passesBy(way!, junction.x, junction.y)).toBe(true);
        // from the table of the annex (the source) to the hub, border to border
        expect(way![0].y).toBeCloseTo(map.y + 3);
      }
      expect(ways[0]![ways[0]!.length - 1].y).toBeCloseTo(upper[0].y - 3);
      expect(ways[1]![ways[1]!.length - 1].y).toBeCloseTo(upper[1].y - 3);
      // below the junction, both links run the very same way
      const [first, second] = ways.map((way) => trunkOf(way!, junction).map((point) => point.toArray()));
      expect(first).toEqual(second);
    });
  }

  it('keeps the junction under the layer when the table stands beyond it', () => {
    const far = card('far', 200, -50);
    const way = gatherPaths([{ source: far, target: upper[0], gather: gather('source') }], [upper[0], far], axes, 1, false)[0]?.points;
    expect(passesBy(way!, line.right - 2, line.y)).toBe(true);
  });

  it('leaves the links that do not gather to the router', () => {
    expect(gatherPaths([{ source: map, target: upper[0] }], [map, upper[0]], axes, 1, true)).toEqual([null]);
  });

  it('tells the links of a tree, their common end, the pieces they run along and the longest way among them', () => {
    const ways = gatherPaths(links, [...upper, map], axes, 1, false);
    expect(ways[0]!.group).toBe(ways[1]!.group);
    expect(ways.map((way) => way!.common)).toEqual(['start', 'start']);
    // from the table: the trunk up to the junction under the layer, then a branch each
    const [first, second] = ways.map((way) => way!.pieces);
    expect(first[0]).toEqual(second[0]);
    expect(first[0].to).toBeGreaterThanOrEqual(line.y - (map.y + 3) - 1e-6);
    expect(first[1].id).not.toBe(second[1].id);
    const longest = Math.max(...ways.map((way) => way!.points.slice(1).reduce((sum, point, at) => sum + point.distanceTo(way!.points[at]), 0)));
    expect(ways[0]!.span).toBeCloseTo(longest);
  });
});

describe('gatherPaths, by distance', () => {
  // a table, and three tables over it, referring to it: two side by side, one far aside
  const table = card('table', 0, -60);
  const near = [card('left', -8, 0), card('right', 8, 0)];
  const far = card('far', 200, 0);
  const refs = [...near, far].map((source) => ({ source, target: table, relation: 'ref', bundle: true }));
  const trunkOf2 = (points: readonly THREE.Vector3[]) => points.slice(-2).map((p) => p.toArray());

  for (const orthogonal of [false, true]) {
    it(`meets the links that come close on their way to a table, and leaves the others to the router (${orthogonal ? 'right angles' : 'curves'})`, () => {
      const ways = gatherPaths(refs, [table, ...near, far], axes, 1, orthogonal, 0.6, 20);
      const [left, right] = ways;
      expect(left).not.toBeNull();
      expect(right).not.toBeNull();
      // they reach the table along the same way: the same last points, and the same piece nearest it
      expect(trunkOf2(left!.points)).toEqual(trunkOf2(right!.points));
      expect(left!.pieces[0].id).toBe(right!.pieces[0].id);
      expect(left!.common).toBe('end');
      // each starts from its own card and ends on the table
      expect(left!.points[0].x).toBeLessThan(0);
      expect(right!.points[0].x).toBeGreaterThan(0);
      expect(left!.points[left!.points.length - 1].y).toBeCloseTo(table.y + 3);
    });
  }

  it('meets nothing when the reach is 0', () => {
    expect(gatherPaths(refs, [table, ...near, far], axes, 1, false, 0.6, 0)).toEqual([null, null, null]);
  });

  it('keeps apart the links of other relations, or reaching other sides of the table', () => {
    const mixed = [{ ...refs[0] }, { ...refs[1], relation: 'other' }];
    expect(gatherPaths(mixed, [table, ...near], axes, 1, false, 0.6, 20)).toEqual([null, null]);
  });

  it('meets the links that come close first, then the others nearer the table', () => {
    // c far enough aside, and the table far enough down, for the two junctions to keep apart: nearer, they would be one
    const table = card('table', 0, -100);
    const three = [card('a', -10, 0), card('b', -4, 0), card('c', 80, -20)];
    const ways = gatherPaths(three.map((source) => ({ source, target: table, bundle: true })), [table, ...three], axes, 1, false, 0.6, 30);
    // a and b share two pieces (the one they meet on, and the one to the table); c shares only the last one with them
    expect(ways[0]!.pieces[1].id).toBe(ways[1]!.pieces[1].id);
    expect(ways[2]!.pieces.map((piece) => piece.id)).toContain(ways[0]!.pieces[0].id);
    expect(ways[2]!.pieces.map((piece) => piece.id)).not.toContain(ways[0]!.pieces[1].id);
  });
});

describe('gatheredPoint', () => {
  const ways = gatherPaths(links, [...upper, map], axes, 1, true).map((way) => way!);
  const at = (way: (typeof ways)[number], progress: number, cut: number) => gatheredPoint(way, progress, cut, new THREE.Vector3());

  it('puts the points of the trunk at one place for every link of the tree, so that they take one colour', () => {
    // the links start from the table under the layer: their first points are on the trunk
    for (const progress of [0, 0.05, 0.1]) expect(at(ways[0], progress, 0).toArray()).toEqual(at(ways[1], progress, 0).toArray());
  });

  it('draws each piece once: a link after another gathers the part already drawn on the point it stops at', () => {
    const drawn = new Set<string>();
    expect(drawnUpTo(ways[0], drawn)).toBe(0);
    const cut = drawnUpTo(ways[1], drawn);
    expect(cut).toBeCloseTo(ways[1].pieces[0].to);
    const junction = junctionOf(ways[1].points);
    for (const progress of [0, 0.05]) {
      const point = at(ways[1], progress, cut);
      expect(point.x).toBeCloseTo(junction.x);
      expect(point.y).toBeCloseTo(junction.y);
    }
    // the branch is still drawn, up to the card of the layer
    expect(at(ways[1], 1, cut).y).toBeCloseTo(upper[1].y - 3);
  });

  it('spreads the shorter ways of a tree over the longest one: their far end comes before the end of the gradient', () => {
    const lengths = ways.map((way) => way.points.slice(1).reduce((sum, point, index) => sum + point.distanceTo(way.points[index]), 0));
    const shorter = lengths[0] < lengths[1] ? 0 : 1;
    const end = ways[shorter].points[ways[shorter].points.length - 1];
    // the shorter link reaches its card before the progress reaches its end
    expect(at(ways[shorter], lengths[shorter] / ways[shorter].span, 0).distanceTo(end)).toBeLessThan(1e-6);
  });
});

describe('the settling of the trees', () => {
  // a table, and five tables over it referring to it, spread unevenly
  const table = card('table', 0, -80);
  const sources = [card('a', -60, 0), card('b', -45, 5), card('c', -10, 0), card('d', 30, 10), card('e', 70, 0)];
  const refs = sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true }));
  const obstacles = [table, ...sources];
  /** The ink of the trees: the length of every piece, once, whichever links run along it. */
  const ink = (ways: readonly (GatheredWay | null)[]): number => {
    const pieces = new Map<string, number>();
    for (const way of ways) {
      if (!way) continue;
      let from = 0;
      for (const piece of way.pieces) {
        pieces.set(piece.id, piece.to - from);
        from = piece.to;
      }
    }
    return [...pieces.values()].reduce((sum, length) => sum + length, 0);
  };

  it('cools down step after step, until it is still', () => {
    const state = bundleLinks(refs, obstacles, axes, 1, false, 0.6, 20);
    expect(state.cold).toBe(false);
    let steps = 0;
    while (!state.cold && steps < 500) {
      relaxBundles(state);
      steps++;
    }
    expect(state.cold).toBe(true);
    expect(steps).toBeGreaterThan(1);
    expect(state.temperature).toBeLessThan(1);
    // cold, a step moves nothing
    expect(relaxBundles(state)).toBe(0);
  });

  /** How much the ways turn, all of them, in degrees. */
  const turns = (ways: readonly (GatheredWay | null)[]): number => {
    let total = 0;
    for (const way of ways) {
      const points = way?.points ?? [];
      for (let at = 1; at + 1 < points.length; at++) {
        const [u, v] = [points[at].clone().sub(points[at - 1]), points[at + 1].clone().sub(points[at])];
        if (u.length() > 1e-6 && v.length() > 1e-6) total += (u.angleTo(v) * 180) / Math.PI;
      }
    }
    return total;
  };

  it('moves the junctions to where the trees turn less, for hardly more ink, and every link still reaches the table', () => {
    const state = bundleLinks(refs, obstacles, axes, 1, false, 0.6, 20);
    const before = bundleWays(state, true);
    while (!state.cold) relaxBundles(state);
    const after = bundleWays(state, true);
    expect(turns(after)).toBeLessThan(turns(before));
    expect(ink(after)).toBeLessThan(ink(before) * 1.05);
    for (const way of after.filter((way) => way !== null)) {
      const end = way!.points[way!.points.length - 1];
      expect(end.y).toBeCloseTo(table.y + 3);
    }
  });

  it('keeps the junctions out of the cards', () => {
    // a card right where the links of a and b would meet
    const wall = card('wall', -50, -30, 30, 20);
    const state = bundleLinks(refs, [...obstacles, wall], axes, 1, false, 0.6, 20);
    while (!state.cold) relaxBundles(state);
    for (const tree of state.trees) {
      for (const knot of tree.junctions) {
        const inside = Math.abs(knot.x - wall.x) < 15 && Math.abs(knot.y - wall.y) < 10;
        expect(inside).toBe(false);
      }
    }
  });

  it('meets the lines that came close while it settled', () => {
    // two pairs far apart at first: settling draws their junctions together, under the reach, and they meet
    const pairs = [card('p', -40, 0), card('q', -34, 0), card('r', 34, 0), card('s', 40, 0)];
    const state = bundleLinks(pairs.map((source) => ({ source, target: table, bundle: true })), [table, ...pairs], axes, 1, false, 0.6, 12);
    const junctionsAt = (): number => state.trees.reduce((sum, tree) => sum + tree.junctions.size, 0);
    const first = junctionsAt();
    while (!state.cold) relaxBundles(state);
    const ways = bundleWays(state, true);
    // every link is still in the tree, and the tree has as many junctions as it needs to join them all, no more
    expect(ways.every((way) => way !== null)).toBe(true);
    expect(junctionsAt()).toBeGreaterThanOrEqual(Math.min(first, 1));
    expect(junctionsAt()).toBeLessThanOrEqual(pairs.length - 1);
  });
});

describe('treeVertices', () => {
  const v = (x: number, y: number) => new THREE.Vector3(x, y, 0);
  const way: GatheredWay = { points: [v(0, 0), v(0, 10), v(0, 20), v(-10, 20)], group: 'g', common: 'start', pieces: [{ id: 't', to: 15 }, { id: 'b', to: 30 }], span: 40 };

  it('runs through every point of the way, each placed in the gradient by how far it stands from the common end', () => {
    const { points, progress } = treeVertices(way, 0, 96);
    expect(points.map((point) => point.toArray().slice(0, 2))).toEqual([[0, 0], [0, 10], [0, 20], [-10, 20]]);
    expect(progress).toEqual([0, 0.25, 0.5, 0.75]);
  });

  it('starts where the part drawn by another link stops', () => {
    const { points, progress } = treeVertices(way, 15, 96);
    expect(points[0].toArray().slice(0, 2)).toEqual([0, 15]);
    expect(progress[0]).toBeCloseTo(15 / 40);
    expect(points.length).toBe(3);
  });

  it('keeps no more points than the room it has, its two ends included', () => {
    const many: GatheredWay = { ...way, points: Array.from({ length: 300 }, (_, at) => v(at, 0)), span: 299 };
    const { points } = treeVertices(many, 0, 96);
    expect(points.length).toBe(97);
    expect(points[0].x).toBe(0);
    expect(points[96].x).toBe(299);
  });

  it('counts from the end when the common end is the target', () => {
    const reversed: GatheredWay = { ...way, points: [...way.points].reverse(), common: 'end' };
    expect(treeVertices(reversed, 0, 96).progress).toEqual([0.25, 0.5, 0.75, 1]);
  });
});

describe('the pieces of a curved tree', () => {
  const table = card('table', 0, -100);
  const sources = [card('a', -12, 0), card('b', 12, 0)];
  const refs = sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true }));
  /** How far the points of a way stray from the straight line between its two ends, at most. */
  const stray = (points: readonly THREE.Vector3[], from: THREE.Vector3, to: THREE.Vector3): number => {
    const line = to.clone().sub(from).normalize();
    return Math.max(...points.map((point) => point.clone().sub(from).cross(line).length()));
  };

  it('run straight, and turn only near their ends', () => {
    const [way] = gatherPaths(refs, [table, ...sources], axes, 1, false, 0.6, 30);
    const points = way!.points;
    // the last piece, from the junction to the table, keeps to the straight line but for its turns at its ends
    const end = points[points.length - 1];
    const trunk = points.slice(-(16 + 1));
    const middle = trunk.slice(4, -4);
    expect(stray(middle, trunk[0], end)).toBeLessThan(0.1 * trunk[0].distanceTo(end));
  });

  it('go round a card right in their way', () => {
    // a card right on the straight way from the junction down to the table
    const wall = card('wall', 0, -55, 6, 6);
    const [way] = gatherPaths(refs, [table, ...sources, wall], axes, 1, false, 0.6, 30);
    const points = way!.points;
    const box = { x: wall.x, y: wall.y, halfWidth: 3, halfHeight: 3 };
    for (let at = 0; at + 1 < points.length; at++) expect(crossesBox(points[at].x, points[at].y, points[at + 1].x, points[at + 1].y, box, 0)).toBe(false);
  });

  it('meet ahead of the cards they leave, by a turn at least, at one junction that stays', () => {
    const state = bundleLinks(refs, [table, ...sources], axes, 1, false, 0.6, 30);
    const ids = new Set<string>();
    while (!state.cold) {
      relaxBundles(state);
      for (const tree of state.trees) for (const knot of tree.junctions) ids.add(knot.id);
    }
    // the two links meet once and for all: no junction made again and again in their place
    expect(ids.size).toBe(1);
    const [knot] = [...state.trees[0].junctions];
    // the cards' bottoms stand at y = -3, the links leave them downwards
    expect(knot.y).toBeLessThanOrEqual(-3 - 3 * ORTHO_STUB + 1e-6);
  });
});

describe('gatherLines', () => {
  const block = (id: string, x: number, y: number, width: number, height: number): ProjectBlock =>
    ({ id, label: id, languages: [], layer: 0, center: { x, y, z: 0 }, width, height, caption: { lines: [id], lineHeight: 1, band: 1, width }, depth: 0, nodeCount: 1 }) as ProjectBlock;

  it('draws a line under each layer, between it and the annex, across the width of the layer', () => {
    const lines = gatherLines([block('Staging', 0, 0, 20, 40), block('Raw Vault', 30, 0, 30, 40), block('Other/crm', 0, -40, 20, 10)])!;
    expect([...lines.keys()]).toEqual(['Staging', 'Raw Vault']);
    const raw = lines.get('Raw Vault')!;
    expect([raw.left, raw.right]).toEqual([15, 45]);
    expect(raw.y).toBeLessThan(-20);
    expect(raw.y).toBeGreaterThan(-35);
  });

  it('draws none without an annex', () => {
    expect(gatherLines([block('Staging', 0, 0, 20, 40)])).toBeNull();
  });
});

describe('the settling of the trees, straight and clear', () => {
  const table = card('table', 0, -80);
  const sources = [card('a', -60, 0), card('b', -45, 5), card('c', -10, 0), card('d', 30, 10), card('e', 70, 0)];
  const refs = sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true }));
  const settle = (state: ReturnType<typeof bundleLinks>) => {
    while (!state.cold) relaxBundles(state);
    return state;
  };
  const junctionsOf = (state: ReturnType<typeof bundleLinks>) => state.trees.flatMap((tree) => [...tree.junctions]);
  /** How much the ways turn, all along: the sum of the angles between their pieces. */
  const turning = (ways: readonly (GatheredWay | null)[]): number => {
    let total = 0;
    for (const way of ways) {
      if (!way) continue;
      for (let at = 1; at + 1 < way.points.length; at++) {
        const [a, b, c] = [way.points[at - 1], way.points[at], way.points[at + 1]];
        const [u, v] = [b.clone().sub(a), c.clone().sub(b)];
        if (u.lengthSq() > 1e-12 && v.lengthSq() > 1e-12) total += u.angleTo(v);
      }
    }
    return total;
  };
  const distanceTo = (p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number => {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
  };

  it('straightens the ways as it settles: they turn less at the junctions than when the trees were made', () => {
    const state = bundleLinks(refs, [table, ...sources], axes, 1, false, 0.6, 20);
    const before = turning(bundleWays(state, true));
    const after = turning(bundleWays(settle(state), true));
    expect(after).toBeLessThan(before);
  });

  it('keeps the junctions clear of the links that are in no tree', () => {
    // where the junctions settle on their own, a link of another relation runs straight across, from a card to another
    const alone = settle(bundleLinks(refs, [table, ...sources], axes, 1, false, 0.6, 20));
    const y = junctionsOf(alone)[0].y;
    const [left, right] = [card('left', -150, y), card('right', 150, y)];
    const across = { source: left, target: right, relation: 'other' };
    const state = settle(bundleLinks([...refs, across], [table, ...sources, left, right], axes, 1, false, 0.6, 20));
    const room = Math.max(2 * 0.6, ORTHO_STUB);
    const [a, b] = [{ x: left.x + 5, y }, { x: right.x - 5, y }];
    for (const knot of junctionsOf(state)) expect(distanceTo(knot, a, b)).toBeGreaterThanOrEqual(room - 1e-6);
  });

  it('keeps the junctions out of the frame of a cluster that holds none of their cards', () => {
    const alone = settle(bundleLinks(refs, [table, ...sources], axes, 1, false, 0.6, 20));
    const at = junctionsOf(alone)[0];
    const frame = card('frame', at.x, at.y, 16, 12);
    frame.meshes = { ...frame.meshes!, isFrame: true };
    const state = settle(bundleLinks(refs, [table, ...sources, frame], axes, 1, false, 0.6, 20));
    for (const knot of junctionsOf(state)) {
      const inside = Math.abs(knot.x - frame.x) < 8 && Math.abs(knot.y - frame.y) < 6;
      expect(inside).toBe(false);
    }
  });
});

describe('LinkRouter, with links meeting in trees', () => {
  it('settles the trees a step each frame after routing, until they are cold, then leaves them be', () => {
    const table = card('table', 0, -80);
    const sources = [card('a', -60, 0), card('b', -45, 5), card('c', -10, 0), card('d', 30, 10)];
    const links = sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true, route: { bend: 0, target: 0 } as Route }));
    const router = new LinkRouter();
    router.set(links, [table, ...sources], 1, { ...DEFAULT_CURVE, bundle: 20 });
    router.update(axes, 0);
    expect(router.settling).toBe(true);
    const first = links.map((link) => link.route.gathered?.points.map((point) => point.toArray()));
    let frames = 0;
    // the frames come quicker than the routing: only the settling moves the trees
    while (router.settling && frames < 500) router.update(axes, 1 + frames++ * 1e-3);
    expect(router.settling).toBe(false);
    expect(frames).toBeGreaterThan(1);
    const settled = links.map((link) => link.route.gathered?.points.map((point) => point.toArray()));
    expect(settled).not.toEqual(first);
    expect(links.every((link) => link.route.gathered)).toBe(true);
  });
});

describe('gatherPaths, from a box to a table in another', () => {
  // two boxes side by side: two tables of the left one refer to a table of the right one
  const [left, right] = [{ left: -50, right: 0, bottom: -30, top: 30 }, { left: 20, right: 70, bottom: -30, top: 30 }];
  const table = card('hub', 45, 0);
  const sources = [card('a', -25, 15), card('b', -25, -15)];
  const doors: Gather = {
    key: 'left',
    below: 'target',
    door: { at: left.right + 4, sx: 1, sy: 0, low: left.bottom, high: left.top },
    entry: { at: right.left - 4, sx: -1, sy: 0, low: right.bottom, high: right.top },
  };
  const onLine = (points: readonly THREE.Vector3[], x: number) => points.filter((point) => Math.abs(point.x - x) < 1e-6).map((point) => point.y.toFixed(3));

  for (const orthogonal of [false, true]) {
    it(`meets at the door of their box, and comes into the other by its door facing back (${orthogonal ? 'right angles' : 'curves'})`, () => {
      const ways = gatherPaths(sources.map((source) => ({ source, target: table, relation: 'ref', gather: doors })), [table, ...sources], axes, 1, orthogonal, 0.6, 0);
      const [a, b] = ways.map((way) => way!.points);
      // both pass the door of their box at one point, and the door of the other box at one point
      expect(onLine(a, doors.door.at)).toEqual(onLine(b, doors.door.at));
      expect(onLine(a, doors.door.at).length).toBeGreaterThan(0);
      expect(onLine(a, doors.entry!.at)).toEqual(onLine(b, doors.entry!.at));
      expect(onLine(a, doors.entry!.at).length).toBeGreaterThan(0);
      // they reach the table across its side facing that door
      expect(a[a.length - 1].x).toBeCloseTo(table.x - 5);
      // and leave their cards across the side facing the door of their box
      expect(a[0].x).toBeCloseTo(sources[0].x + 5);
    });
  }
});

describe('LinkRouter, as the view turns', () => {
  it('keeps the trees as they stood in the scene when the view turns, rather than starting them over', () => {
    const table = card('table', 0, -80);
    const sources = [card('a', -60, 0), card('b', -45, 5), card('c', -10, 0)];
    const links = sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true, route: { bend: 0, target: 0 } as Route }));
    const router = new LinkRouter();
    router.set(links, [table, ...sources], 1, { ...DEFAULT_CURVE, bundle: 20 });
    // settled, frame after frame
    let now = 0;
    router.update(axes, now);
    for (let frame = 0; frame < 500 && router.settling; frame++) router.update(axes, (now += 16));
    expect(router.settling).toBe(false);
    const before = links.map((link) => link.route.gathered!.points.map((point) => point.clone()));
    // turned a little (the cards, flat, turning with the screen), long enough after: routed again, the trees turned
    // with the view, their ways where they were in the scene
    const turned = { right: new THREE.Vector3(Math.cos(0.1), Math.sin(0.1), 0), up: new THREE.Vector3(-Math.sin(0.1), Math.cos(0.1), 0) };
    router.update(turned, (now += 1000));
    links.forEach((link, index) => {
      const after = link.route.gathered!.points;
      const apart = Math.max(...after.map((point) => Math.min(...before[index].map((other) => point.distanceTo(other)))));
      expect(apart).toBeLessThan(2);
    });
  });

  it('settles the trees a little each frame, however many there are, rather than all at once', () => {
    let state = 3;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const cards = Array.from({ length: 200 }, (_, at) => card(`n${at}`, 400 * random(), 400 * random()));
    const links = Array.from({ length: 400 }, (_, at) => ({ source: cards[(at * 7 + 5) % 200], target: cards[Math.floor(random() ** 3 * 200)], relation: 'ref', bundle: true, route: { bend: 0, target: 0 } as Route })).filter((link) => link.source !== link.target);
    const router = new LinkRouter();
    router.set(links, cards, 1, DEFAULT_CURVE);
    router.update(axes, 0);
    // a frame of settling takes some milliseconds, not the whole settling
    let worst = 0;
    for (let frame = 1; frame <= 20 && router.settling; frame++) {
      const start = performance.now();
      router.update(axes, frame * 16);
      worst = Math.max(worst, performance.now() - start);
    }
    expect(worst).toBeLessThan(120);
  });
});

describe('curve, a piece of a tree', () => {
  it('runs straight rather than in an S when its ends stand nearly in line', () => {
    // down out of a card, down into a junction a little aside
    const points = curve({ x: 0, y: 0, sx: 0, sy: -1 }, { x: 2, y: -20, sx: 0, sy: 1 }, 6);
    const [dx, dy] = [2, -20];
    const sides = points.map((point) => Math.sign(Math.round(1e6 * (dx * point.y - dy * point.x)) || 0));
    expect(sides.includes(1) && sides.includes(-1)).toBe(false);
  });
});

describe('the branching of the trees, as they settle', () => {
  /** How far the heading of a way swings, all along it: a way that loops turns more than half a turn and back again. */
  const swing = (points: readonly THREE.Vector3[]): number => {
    let [heading, low, high, previous] = [0, 0, 0, NaN];
    for (let at = 1; at < points.length; at++) {
      const [dx, dy] = [points[at].x - points[at - 1].x, points[at].y - points[at - 1].y];
      if (Math.hypot(dx, dy) < 1e-6) continue;
      const angle = Math.atan2(dy, dx);
      if (!Number.isNaN(previous)) {
        let turn = angle - previous;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;
        heading += turn;
        [low, high] = [Math.min(low, heading), Math.max(high, heading)];
      }
      previous = angle;
    }
    return ((high - low) * 180) / Math.PI;
  };
  /** A layout drawn at random, the same at every run. */
  const layout = (seed: number) => {
    let state = seed;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const table = card('table', 0, -80);
    const sources = Array.from({ length: 7 }, (_, at) => card(`s${at}`, -90 + 180 * random(), -20 + 50 * random()));
    return { table, sources };
  };

  for (const orthogonal of [false, true]) {
    it(`draws no way looping round a junction, however the cards stand (${orthogonal ? 'right angles' : 'curves'})`, () => {
      for (let seed = 1; seed <= 60; seed++) {
        const { table, sources } = layout(seed);
        const ways = gatherPaths(sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, ...sources], axes, 1, orthogonal, 0.6, 25);
        for (const way of ways) if (way) expect(swing(way.points), `seed ${seed}`).toBeLessThan(240);
      }
    });
  }
});

describe('the ways of a tree, through its junctions', () => {
  it('run on through every junction without breaking: the same way in and out', () => {
    for (let seed = 1; seed <= 60; seed++) {
      let state = seed;
      const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
      const table = card('table', 0, -80);
      const sources = Array.from({ length: 7 }, (_, at) => card(`s${at}`, -90 + 180 * random(), -20 + 50 * random()));
      const bundles = bundleLinks(sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, ...sources], axes, 1, false, 0.6, 25);
      while (!bundles.cold) relaxBundles(bundles);
      const ways = bundleWays(bundles, true);
      const junctions = bundles.trees.flatMap((tree) => [...tree.junctions]);
      for (const way of ways) {
        if (!way) continue;
        const points = way.points;
        for (let at = 1; at + 1 < points.length; at++) {
          if (!junctions.some((knot) => Math.abs(knot.x - points[at].x) < 1e-6 && Math.abs(knot.y - points[at].y) < 1e-6)) continue;
          const [u, v] = [points[at].clone().sub(points[at - 1]), points[at + 1].clone().sub(points[at])];
          if (u.length() < 1e-6 || v.length() < 1e-6) continue;
          // the samples on either side turn no more than those of a tight curve do (a break was up to 90 degrees)
          expect((u.angleTo(v) * 180) / Math.PI, `seed ${seed}`).toBeLessThan(45);
        }
      }
    }
  });
});

describe('the ways of a tree, on the whole', () => {
  it('turn little: out of their cards towards their junction, through junctions in line with what they gather', () => {
    let [turned, ways] = [0, 0];
    for (let seed = 1; seed <= 60; seed++) {
      let state = seed;
      const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
      const table = card('table', 0, -80);
      const sources = Array.from({ length: 7 }, (_, at) => card(`s${at}`, -90 + 180 * random(), -20 + 50 * random()));
      for (const way of gatherPaths(sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, ...sources], axes, 1, false, 0.6, 25)) {
        if (!way) continue;
        const points = way.points;
        for (let at = 1; at + 1 < points.length; at++) {
          const [u, v] = [points[at].clone().sub(points[at - 1]), points[at + 1].clone().sub(points[at])];
          if (u.length() > 1e-6 && v.length() > 1e-6) turned += (u.angleTo(v) * 180) / Math.PI;
        }
        ways++;
      }
    }
    // a way turned 169 degrees on average when its cards were left square and its junctions stood off its line; 124 when
    // its pieces were single curves and its junctions met in turns one after the other
    expect(turned / ways).toBeLessThan(95);
  });
});

describe('the links that may share a way', () => {
  const table = card('table', 0, -60);
  const [left, right] = [card('left', -8, 0), card('right', 8, 0)];

  it('meet when they reach the same table, read the same way', () => {
    const ways = gatherPaths([left, right].map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, left, right], axes, 1, false, 0.6, 20);
    expect(ways[0]!.group).toBe(ways[1]!.group);
  });

  it('never meet when they are read opposite ways, however alike', () => {
    const ways = gatherPaths(
      [{ source: left, target: table, relation: 'ref', bundle: true }, { source: right, target: table, relation: 'ref', bundle: true, flip: true }],
      [table, left, right],
      axes,
      1,
      false,
      0.6,
      20,
    );
    // each alone in its tree: left to the router, both
    expect(ways).toEqual([null, null]);
  });
});

describe('the lines of a tree that cross', () => {
  /** Nine cards over a table, drawn at random (the same at every run), apart from one another as a layout puts them. */
  const layout = (seed: number): { table: GraphNode; sources: GraphNode[] } => {
    let state = seed;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const sources: GraphNode[] = [];
    for (let tries = 0; sources.length < 9 && tries < 500; tries++) {
      const [x, y] = [-90 + 180 * random(), -20 + 50 * random()];
      if (sources.every((other) => Math.abs(other.x - x) > 14 || Math.abs(other.y - y) > 10)) sources.push(card(`s${sources.length}`, x, y));
    }
    return { table: card('table', 0, -80), sources };
  };
  /** Whether the line from `a` to `b` crosses that from `c` to `d`, away from their ends. */
  const cross = (a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): boolean => {
    const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
    const denominator = rx * sy - ry * sx;
    if (Math.abs(denominator) < 1e-12) return false;
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator;
    const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator;
    return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99;
  };

  it('meet where they cross: once settled, no two lines of one tree cross', () => {
    let crossings = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { table, sources } = layout(seed);
      const bundles = bundleLinks(sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, ...sources], axes, 1, false, 0.6, 25);
      while (!bundles.cold) relaxBundles(bundles);
      bundleWays(bundles, true);
      for (const tree of bundles.trees) {
        const knots = [...tree.leaves.map((leaf) => leaf.knot), ...tree.junctions].filter((knot) => knot.parent);
        for (let i = 0; i < knots.length; i++) {
          for (let j = i + 1; j < knots.length; j++) {
            const [a, b] = [knots[i], knots[j]];
            if (a.parent === b.parent || a.parent === b || b.parent === a) continue;
            if (cross(a, a.parent!, b, b.parent!)) crossings++;
          }
        }
      }
    }
    expect(crossings).toBe(0);
  });

  /** Whether two pieces run the same way, within 10 degrees: lines turning into a junction on one circle lie on one another, they do not cross. */
  const alike = (a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): boolean => {
    const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
    return Math.abs(rx * sy - ry * sx) <= Math.sin((10 * Math.PI) / 180) * Math.hypot(rx, ry) * Math.hypot(sx, sy);
  };

  /** How near a junction the lines coming into it turn onto its way: the radius of their last turn, at most. */
  const ARRIVAL = 3;

  it('meet where they cross as they are drawn, curves round the cards and all', () => {
    const key = (at: { x: number; y: number }): string => `${at.x.toFixed(4)},${at.y.toFixed(4)}`;
    let crossed = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const { table, sources } = layout(seed);
      const bundles = bundleLinks(sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, ...sources], axes, 1, false, 0.6, 25);
      while (!bundles.cold) relaxBundles(bundles);
      const ways = bundleWays(bundles, true).filter((way) => way !== null);
      // where the lines come into a junction, on its circle, they lie on one another: they merge there, they do not cross
      const junctions = bundles.trees.flatMap((tree) => [...tree.junctions]);
      const merging = (at: { x: number; y: number }): boolean => junctions.some((knot) => Math.hypot(knot.x - at.x, knot.y - at.y) < ARRIVAL);
      // two ways of one tree crossing, away from the pieces they share and the points where they meet
      for (let i = 0; i < ways.length; i++) {
        for (let j = i + 1; j < ways.length; j++) {
          if (ways[i].group !== ways[j].group) continue;
          const [a, b] = [ways[i].points, ways[j].points];
          const shared = new Set(a.slice(1).map((at, k) => key(a[k]) + key(at)));
          const on = new Set(a.map(key));
          const pieces = b.slice(1).map((at, k) => [b[k], at] as const).filter(([c, d]) => !shared.has(key(c) + key(d)) && !on.has(key(c)) && !on.has(key(d)));
          if (pieces.some(([c, d]) => !merging(c) && a.slice(1).some((at, k) => cross(a[k], at, c, d) && !alike(a[k], at, c, d)))) crossed++;
        }
      }
    }
    // 78 pairs crossed before the lines met where they cross, as they are drawn, the settling going on meanwhile, and
    // turned into their junction on one circle
    expect(crossed).toBe(0);
  });
});

describe('arcsAndLine, a piece turning only where it must', () => {
  /** How far the heading turns from each piece of a way to the next, in degrees. */
  const breaks = (points: readonly { x: number; y: number }[]): number[] =>
    points.slice(2).map((at, k) => {
      const [u, v] = [new THREE.Vector2(points[k + 1].x - points[k].x, points[k + 1].y - points[k].y), new THREE.Vector2(at.x - points[k + 1].x, at.y - points[k + 1].y)];
      return (Math.acos(Math.max(-1, Math.min(1, u.dot(v) / (u.length() * v.length())))) * 180) / Math.PI;
    });

  it('turns tight at its ends and runs straight between them, its heading never breaking', () => {
    // down out of a card, then right into a junction
    const points = arcsAndLine({ x: 0, y: 0 }, { x: 0, y: -1 }, { x: 30, y: -20 }, { x: 1, y: 0 }, 3)!;
    expect(points[0]).toEqual({ x: 0, y: 0 });
    expect(points[points.length - 1]).toEqual({ x: 30, y: -20 });
    // no sharp angle: a little more than the step of an arc at most
    expect(Math.max(...breaks(points))).toBeLessThan(15);
    // one long straight piece in the middle
    const longest = Math.max(...points.slice(1).map((at, k) => Math.hypot(at.x - points[k].x, at.y - points[k].y)));
    expect(longest).toBeGreaterThan(20);
    // and leaves and reaches its ends the ways asked, within a step of an arc
    const heading = (a: { x: number; y: number }, b: { x: number; y: number }) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    expect(Math.abs(heading(points[0], points[1]) + 90)).toBeLessThan(12);
    expect(Math.abs(heading(points[points.length - 2], points[points.length - 1]))).toBeLessThan(12);
  });

  it('runs straight when its ends stand in line', () => {
    expect(arcsAndLine({ x: 0, y: 0 }, { x: 0, y: -1 }, { x: 0, y: -20 }, { x: 0, y: -1 }, 3)).toEqual([{ x: 0, y: 0 }, { x: 0, y: -20 }]);
  });

  it('turns on circles of their own size at either end', () => {
    // the same ends, a tight turn into the junction or a wide one
    const [tight, wide] = [1, 6].map((end) => arcsAndLine({ x: 0, y: 0 }, { x: 0, y: -1 }, { x: 30, y: -20 }, { x: 1, y: 0 }, 3, end)!);
    // the wide turn starts further from the junction: the straight line stops sooner
    const endOfLine = (points: { x: number; y: number }[]) => {
      const lengths = points.slice(1).map((at, k) => Math.hypot(at.x - points[k].x, at.y - points[k].y));
      return points[lengths.indexOf(Math.max(...lengths)) + 1];
    };
    expect(Math.hypot(endOfLine(tight).x - 30, endOfLine(tight).y + 20)).toBeLessThan(Math.hypot(endOfLine(wide).x - 30, endOfLine(wide).y + 20));
  });
});

describe('the settling of the trees, to the end', () => {
  it('settles within a few dozen steps, the trees changing shape or not', () => {
    for (let seed = 1; seed <= 30; seed++) {
      let state = seed;
      const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
      const table = card('table', 0, -80);
      const sources = Array.from({ length: 9 }, (_, at) => card(`s${at}`, -90 + 180 * random(), -20 + 50 * random()));
      const bundles = bundleLinks(sources.map((source) => ({ source, target: table, relation: 'ref', bundle: true })), [table, ...sources], axes, 1, false, 0.6, 25);
      while (!bundles.cold) relaxBundles(bundles);
      // up to 400 when two shapes took turns, each keeping it warm
      expect(bundles.steps, `seed ${seed}`).toBeLessThan(150);
    }
  });
});

describe('the trees of plain nodes (the views of code)', () => {
  /** A plain node: no card, no side, a link leaves and reaches it any way. */
  const plain = (id: string, x: number, y: number, z = 0): GraphNode => {
    const node = new GraphNode(id);
    Object.assign(node, { x, y, z });
    node.write('radius', 1);
    node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => null, rowOffset: () => null };
    return node;
  };
  /** A cloud of plain nodes drawn at random (the same at every run), three of them each referred to by several. */
  const cloud = (seed: number, depth = 0) => {
    let state = seed;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const nodes = Array.from({ length: 24 }, (_, at) => plain(`n${at}`, -60 + 120 * random(), -60 + 120 * random(), depth * (random() - 0.5)));
    const links = nodes.slice(3).map((source, at) => ({ source, target: nodes[at % 3], relation: 'ref', bundle: true }));
    return { nodes, links, random };
  };

  it('never go away from their target to come back to it', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const { nodes, links } = cloud(seed);
      gatherPaths(links, nodes, axes, 1, false, 0.6, 8).forEach((way, index) => {
        if (!way) return;
        const target = links[index].target;
        // the nearest to its target it has come, it never goes back from by more than a node or so
        let nearest = Infinity;
        for (const at of way.points) {
          const off = Math.hypot(at.x - target.x, at.y - target.y);
          nearest = Math.min(nearest, off);
          expect(off - nearest, `seed ${seed}`).toBeLessThan(3);
        }
      });
    }
  });

  it('stand among the nodes they join, in depth too, when the graph is laid out in space', () => {
    const { nodes, links } = cloud(7, 80);
    gatherPaths(links, nodes, axes, 1, false, 0.6, 8).forEach((way, index) => {
      if (!way) return;
      const { source, target } = links[index];
      // the way starts as deep as its source and ends as deep as its target, and stands between the two
      expect(way.points[0].z).toBeCloseTo(source.z, 6);
      expect(way.points[way.points.length - 1].z).toBeCloseTo(target.z, 6);
      const [low, high] = [Math.min(...nodes.map((node) => node.z)), Math.max(...nodes.map((node) => node.z))];
      for (const at of way.points) expect(at.z >= low - 1e-6 && at.z <= high + 1e-6).toBe(true);
    });
  });

  it('follow the nodes that move a little, rather than being drawn anew', () => {
    /** How far apart two ways stand, at most. */
    const apart = (a: readonly THREE.Vector3[], b: readonly THREE.Vector3[]): number =>
      Math.max(...a.map((p) => Math.min(...b.map((q) => p.distanceTo(q)))), ...b.map((p) => Math.min(...a.map((q) => p.distanceTo(q)))));
    const moved = (carry: boolean): number => {
      let [sum, count] = [0, 0];
      for (let seed = 1; seed <= 6; seed++) {
        const { nodes, links, random } = cloud(seed);
        let previous = bundleLinks(links, nodes, axes, 1, false, 0.6, 8);
        while (!previous.cold) relaxBundles(previous);
        let ways = bundleWays(previous, true);
        for (let move = 0; move < 3; move++) {
          for (const node of nodes) [node.x, node.y] = [node.x + (random() - 0.5) * 0.4, node.y + (random() - 0.5) * 0.4];
          const next = bundleLinks(links, nodes, axes, 1, false, 0.6, 8);
          if (carry) carryOver(next, previous);
          while (!next.cold) relaxBundles(next);
          const now = bundleWays(next, true);
          now.forEach((way, index) => {
            const was = ways[index];
            if (way && was) [sum, count] = [sum + apart(way.points, was.points), count + 1];
          });
          [ways, previous] = [now, next];
        }
      }
      return sum / count;
    };
    // the nodes moved by 0.2 at most: the ways, by about 3.7 on average when drawn anew
    const [carried, anew] = [moved(true), moved(false)];
    expect(carried).toBeLessThan(1);
    expect(carried).toBeLessThan(anew / 3);
  }, 60000);
});
