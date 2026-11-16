import { describe, expect, it } from 'vitest';

import { enclosingBall } from '../cluster/enclosing-sphere';
import type { CodeEdge, CodeGraph, CodeNode } from '../graph/code-graph';
import { cardReachIn, placeVault, ringAround } from './place-vault';
import { placeGraph } from './placement';

const card = (id: string, vault: string, cluster?: string, width = 10, height = 6): CodeNode => ({
  id,
  kind: 'table',
  name: id,
  attrs: { vault, cardWidth: width, cardHeight: height, ...(cluster ? { cluster } : {}) },
});
const reference = (source: string, target: string): CodeEdge => ({ source, target, kind: 'references' });

/** A vault of `hubs` hubs, each with satellites, a link between each two neighbours with a satellite, and loose tables. */
function vaultOf(hubs: number): CodeGraph {
  const nodes: CodeNode[] = [];
  const edges: CodeEdge[] = [];
  for (let h = 0; h < hubs; h++) {
    nodes.push(card(`hub_${h}`, 'hub', `hub_${h}`, 8, 4));
    for (let s = 0; s < (h * 7) % 9; s++) {
      nodes.push(card(`sat_${h}_${s}`, 'satellite', `hub_${h}`, 6 + ((s * 5) % 11), 4 + (s % 6)));
      edges.push(reference(`sat_${h}_${s}`, `hub_${h}`));
    }
    if (h > 0) {
      nodes.push(card(`link_${h}`, 'link', `link_${h}`, 12, 5), card(`lsat_${h}`, 'satellite', `link_${h}`));
      edges.push(reference(`link_${h}`, `hub_${h - 1}`), reference(`link_${h}`, `hub_${h}`), reference(`lsat_${h}`, `link_${h}`));
    }
    if (h % 4 === 0) nodes.push(card(`other_${h}`, 'other', undefined, 9, 9));
  }
  return { schema: 'code-graph/3', meta: { name: 'dv', domain: 'data-model' }, nodes, edges };
}

const options = { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' };

/** The circle the viewer draws around each cluster, and around each table in none. */
function circles(graph: CodeGraph, positions: ReadonlyMap<string, { x: number; y: number; z: number }>) {
  const groups = new Map<string, CodeNode[]>();
  for (const node of graph.nodes) {
    const key = String(node.attrs?.['cluster'] ?? node.id);
    groups.set(key, [...(groups.get(key) ?? []), node]);
  }
  return [...groups.values()].map((nodes) => enclosingBall(nodes.map((node) => ({ center: positions.get(node.id)!, radius: cardReachIn(node, 1) }))));
}

describe('ringAround', () => {
  it('sets the hub at the middle and keeps the satellites clear of it and of one another', () => {
    const hub = card('hub', 'hub', 'hub', 20, 8);
    const satellites = Array.from({ length: 30 }, (_, index) => card(`s${index}`, 'satellite', 'hub', 4 + (index % 13), 3 + (index % 5)));
    const places = ringAround(hub, satellites, 1, 1);
    expect(places.get('hub')).toEqual({ x: 0, y: 0, z: 0 });
    const all = [hub, ...satellites];
    for (const a of all)
      for (const b of all.filter((other) => other.id > a.id)) {
        const [p, q] = [places.get(a.id)!, places.get(b.id)!];
        expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(cardReachIn(a, 1) + cardReachIn(b, 1) - 1e-6);
      }
  });
});

describe('placeVault', () => {
  for (const hubs of [1, 3, 12, 40]) {
    it(`lays ${hubs} hubs out in a plane, no sphere of a cluster overlapping another`, () => {
      const graph = vaultOf(hubs);
      const { positions, blocks } = placeVault(graph, options);
      expect(blocks).toEqual([]);
      expect([...positions.values()].every((at) => at.z === 0 && Number.isFinite(at.x + at.y))).toBe(true);
      expect(positions.size).toBe(graph.nodes.length);
      const balls = circles(graph, positions);
      for (let i = 0; i < balls.length; i++)
        for (let j = i + 1; j < balls.length; j++) {
          const [a, b] = [balls[i], balls[j]];
          expect(Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y)).toBeGreaterThan(a.radius + b.radius);
        }
    });
  }

  it('sets a link near the hubs it joins', () => {
    const graph = vaultOf(12);
    const { positions } = placeVault(graph, options);
    const at = (id: string) => positions.get(id)!;
    const distance = (a: string, b: string) => Math.hypot(at(a).x - at(b).x, at(a).y - at(b).y);
    const far = Math.max(...graph.nodes.map((node) => distance('hub_0', node.id)));
    expect(distance('link_1', 'hub_0')).toBeLessThan(far / 2);
  });

  it('is the placement of the graph when asked for', () => {
    const graph = vaultOf(3);
    const placement = placeGraph(graph, { systems: 'auto', depth: 1, unit: 1, gap: 3, minSize: 2, layerOf: {}, groupAttribute: 'cluster', vault: true });
    expect(placement.positions).toEqual(placeVault(graph, options).positions);
  });
});
