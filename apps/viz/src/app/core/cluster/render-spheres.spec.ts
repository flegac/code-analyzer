import { describe, expect, it } from 'vitest';

import type { Ball } from './enclosing-sphere';
import { type LayoutCluster, drawnClusters } from './render-spheres';

const cluster = (id: string, parent: string | null, x: number, radius: number): LayoutCluster => ({ id, parent, center: { x, y: 0, z: 0 }, radius });
const node = (x: number, y = 0): Ball => ({ center: { x, y, z: 0 }, radius: 1 });
const meet = (a: Ball, b: Ball) => Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) < a.radius + b.radius;

describe('drawnClusters', () => {
  it('draws a cluster tight around its nodes, not as big as its room', () => {
    const [drawn] = drawnClusters([cluster('a', null, 0, 100)], () => [node(-5), node(5)], 0);
    expect(drawn.ball.radius).toBeCloseTo(6, 1);
  });

  it('holds the spheres of the sub-clusters', () => {
    const all = [cluster('p', null, 0, 100), cluster('p.a', 'p', -20, 10), cluster('p.b', 'p', 20, 10)];
    const nodes: Record<string, Ball[]> = { 'p.a': [node(-20, 4), node(-20, -4), node(-24)], 'p.b': [node(20, 4), node(20, -4), node(24)], p: [node(0)] };
    const drawn = drawnClusters(all, (one) => nodes[one.id] ?? [], 0);
    const [p, a, b] = drawn.map((one) => one.ball);
    for (const sub of [a, b]) expect(Math.hypot(sub.center.x - p.center.x, sub.center.y - p.center.y) + sub.radius).toBeLessThanOrEqual(p.radius + 1e-6);
    expect(meet(a, b)).toBe(false);
  });

  it('keeps siblings that would meet inside their rooms', () => {
    const all = [cluster('p', null, 0, 100), cluster('p.a', 'p', -10, 10), cluster('p.b', 'p', 10, 10)];
    // two nodes on the edges facing each other: the smallest spheres around them would meet
    const nodes: Record<string, Ball[]> = { 'p.a': [node(-19), node(-1, 0)], 'p.b': [node(1, 0), node(19)] };
    const drawn = drawnClusters(all, (one) => (nodes[one.id] ?? []).map((ball) => ({ ...ball, radius: 0.5 })), 0.4);
    expect(meet(drawn[1].ball, drawn[2].ball)).toBe(false);
  });

  it('shows an envelope and not the one sub-cluster it wraps', () => {
    const all = [cluster('m', null, 0, 30), cluster('m.c', 'm', 0, 20), cluster('m.c.x', 'm.c', 5, 3), cluster('m.c.y', 'm.c', -5, 3)];
    const drawn = drawnClusters(all, (one) => (one.id.length > 3 ? [node(one.center.x)] : one.id === 'm' ? [node(0, 15)] : []), 0);
    expect(drawn.filter((one) => one.shown).map((one) => one.cluster.id)).toEqual(['m', 'm.c.x', 'm.c.y']);
    expect(drawn.find((one) => one.cluster.id === 'm.c.x')?.parent?.id).toBe('m');
  });

  it('tells apart the clusters of the same name in two projects', () => {
    const all = [cluster('r', null, 0, 10), cluster('r.a', 'r', 0, 5), cluster('r', null, 100, 10), cluster('r.a', 'r', 100, 5)];
    const drawn = drawnClusters(all, (one) => [node(one.center.x)], 0);
    expect(drawn.map((one) => Math.round(one.ball.center.x))).toEqual([0, 0, 100, 100]);
    expect(drawn[3].parent).toBe(all[2]);
  });
});
