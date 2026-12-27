import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../graph/model/graph-node';
import { ClusterEnd } from '../../scene/clusters/cluster-ends';
import { LinkRouter } from '../../scene/links/link-router';
import { type Route, routeBends } from '../../scene/links/link-routing';
import { DEFAULT_CURVE, linkCurve } from '../../scene/links/link-span';

const axes = { right: new THREE.Vector3(1, 0, 0), up: new THREE.Vector3(0, 1, 0) };

/** A plain node (no card), as in the views of code. */
const plain = (id: string, x: number, y: number, z: number): GraphNode => {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z });
  node.write('radius', 2);
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => null, rowOffset: () => null };
  return node;
};

/** How far the curve of a link strays from the straight way between its ends, on the screen, as a share of its length there. */
const stray = (source: GraphNode, target: GraphNode, bend: number): number => {
  const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
  linkCurve(source, target, axes, 2, curve, true, bend, 0, DEFAULT_CURVE);
  const [a, b] = [curve.v0, curve.v3];
  const chord = Math.hypot(b.x - a.x, b.y - a.y);
  let far = 0;
  for (const p of curve.getPoints(32)) {
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (chord * chord)));
    far = Math.max(far, Math.hypot(p.x - (a.x + (b.x - a.x) * t), p.y - (a.y + (b.y - a.y) * t)));
  }
  return far / chord;
};

describe('the curves of a graph laid out in space, with its clusters', () => {
  /** Clusters of nodes all around in space, as the data oriented view lays them out, and links between their nodes. */
  const scene = (seed: number) => {
    let state = seed;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const clusters = Array.from({ length: 20 }, () => ({ x: -300 + 600 * random(), y: -300 + 600 * random(), z: -300 + 600 * random(), r: 40 + 40 * random() }));
    const nodes = clusters.flatMap((c, k) => Array.from({ length: 12 }, (_, i) => plain(`c${k}n${i}`, c.x + (random() - 0.5) * c.r, c.y + (random() - 0.5) * c.r, c.z + (random() - 0.5) * c.r)));
    const frames = clusters.map((c, k) => {
      const end = new ClusterEnd(`k${k}`);
      end.place(c, 2 * c.r, 2 * c.r);
      return end.node;
    });
    const links = Array.from({ length: 200 }, () => {
      const target = nodes[Math.floor(random() * nodes.length)];
      const source = nodes[(nodes.indexOf(target) + 1 + Math.floor(random() * (nodes.length - 1))) % nodes.length];
      return { source, target };
    });
    return { links, obstacles: [...nodes, ...frames] };
  };

  it('go about straight to their targets: no wide sweep, nothing like an ellipse', () => {
    let [links, wide, widest] = [0, 0, 0];
    for (let seed = 1; seed <= 10; seed++) {
      const { links: shown, obstacles } = scene(seed);
      const bends = routeBends(shown, obstacles, axes, 2, DEFAULT_CURVE);
      shown.forEach((link, index) => {
        const share = stray(link.source, link.target, bends[index]);
        links++;
        if (share > 0.25) wide++;
        widest = Math.max(widest, share);
      });
    }
    // a link swept as wide as it was long, and 8% wider than a quarter of their length, when a bend cost nothing and
    // was measured against the length of the link in space rather than on the screen
    expect(widest).toBeLessThan(0.5);
    expect(wide / links).toBeLessThan(0.05);
  });

  it('bend as much as their length on the screen allows, however deep they run into the view', () => {
    // a link running mostly into the view, short on the screen, a cluster right on its way there
    const [source, target] = [plain('a', 0, 0, 0), plain('b', 60, 0, 400)];
    const cluster = new ClusterEnd('in the way');
    cluster.place({ x: 30, y: 0, z: 200 }, 50, 50);
    const [bend] = routeBends([{ source, target }], [source, target, cluster.node], axes, 2, DEFAULT_CURVE);
    expect(stray(source, target, bend)).toBeLessThan(0.5);
  });
});

describe('the curves between plain nodes, as the view turns', () => {
  it('stand still in the scene, whatever the view: they are not routed again, nor go round another way', () => {
    // a link with a cluster right in its way, which it goes round
    const [source, target] = [plain('a', -60, 0, 0), plain('b', 60, 0, 0)];
    const wall = new ClusterEnd('in the way');
    wall.place({ x: 0, y: 0, z: 0 }, 20, 20);
    const links = [{ source, target, route: { bend: 0, target: 0 } as Route }];
    const router = new LinkRouter();
    router.set(links, [source, target, wall.node], 2, DEFAULT_CURVE);
    let now = 0;
    for (; now < 2000; now += 16) router.update(axes, now);
    // the points it is drawn through: its way round, or its curve
    const pointsOf = (view: typeof axes): THREE.Vector3[] => {
      const { route } = links[0];
      if (route.gathered) return route.gathered.points.map((point) => point.clone());
      const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
      linkCurve(source, target, view, 2, curve, true, route.bend, route.twist ?? 0, DEFAULT_CURVE, route.slots, route.side);
      return curve.getPoints(16);
    };
    const before = pointsOf(axes);
    // it does go round
    expect(before.some((point) => Math.abs(point.y) > 10)).toBe(true);
    // the view turned round the graph, a while
    let view = axes;
    for (let angle = 0; angle < 1; angle += 0.02, now += 16) {
      view = { right: new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle)), up: new THREE.Vector3(0, 1, 0) };
      router.update(view, now);
    }
    const after = pointsOf(view);
    expect(after.length).toBe(before.length);
    after.forEach((point, index) => expect(point.distanceTo(before[index])).toBeLessThan(1e-6));
  });
});

describe('the links of cards laid out in space, as the view turns', () => {
  it('are not routed again: their bends hold, only their ends follow the cards turning to the camera', () => {
    let state = 5;
    const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
    const card = (id: string): GraphNode => {
      const node = plain(id, -200 + 400 * random(), -200 + 400 * random(), -200 + 400 * random());
      node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => ({ width: 8, height: 5 }), rowOffset: () => null };
      return node;
    };
    const cards = Array.from({ length: 300 }, (_, at) => card(`n${at}`));
    const links = Array.from({ length: 400 }, (_, at) => ({ source: cards[at % 300], target: cards[(at * 7 + 11) % 300], route: { bend: 0, target: 0 } as Route }));
    const bendsAfter = (flat: boolean): number => {
      const router = new LinkRouter();
      for (const link of links) link.route = { bend: 0, target: 0 };
      router.set(links, cards, 1, DEFAULT_CURVE, flat);
      let now = 0;
      for (; now < 2000; now += 16) router.update(axes, now);
      const before = links.map((link) => link.route.target);
      for (let angle = 0; angle < 1; angle += 0.02, now += 16) router.update({ right: new THREE.Vector3(Math.cos(angle), 0, -Math.sin(angle)), up: new THREE.Vector3(0, 1, 0) }, now);
      return links.filter((link, index) => link.route.target !== before[index]).length;
    };
    // in space, nothing is routed again; in a plane seen face on, the cards turning with the view, the links are
    expect(bendsAfter(false)).toBe(0);
    expect(bendsAfter(true)).toBeGreaterThan(0);
  });
});
