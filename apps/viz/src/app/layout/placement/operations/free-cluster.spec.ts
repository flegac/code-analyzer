import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { freeLayouts } from './free-cluster';
import { cardSize, placeClusterGrid } from './place-tables';

/** A component of types drawn at random (the same at every run): a tree of uses, and `extra` more links across it. */
const component = (size: number, extra: number) => {
  let state = size + extra;
  const random = () => ((state = (state * 1103515245 + 12345) % 2147483648) / 2147483648);
  const nodes = Array.from({ length: size }, (_, at) => ({ id: `t${at}`, kind: 'class', name: `t${at}`, attrs: { cluster: 'c', cardWidth: 8 + Math.floor(random() * 6), cardHeight: 4 + Math.floor(random() * 10) } }) as CodeNode);
  const edges: { source: string; target: string; kind: string }[] = [];
  for (let at = 1; at < size; at++) edges.push({ source: `t${at}`, target: `t${Math.floor(random() * at)}`, kind: 'type_of' });
  for (let k = 0; k < extra; k++) {
    const [a, b] = [Math.floor(random() * size), Math.floor(random() * size)];
    if (a !== b) edges.push({ source: `t${a}`, target: `t${b}`, kind: 'type_of' });
  }
  return { schema: 'code-graph/3', meta: { name: 'types' }, nodes, edges } as unknown as CodeGraph;
};

/** How many times the links cross, straight from card to card. */
const crossings = (positions: ReadonlyMap<string, { x: number; y: number }>, edges: readonly { source: string; target: string }[]): number => {
  const side = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  let count = 0;
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const [one, two] = [edges[i], edges[j]];
      if (one.source === two.source || one.source === two.target || one.target === two.source || one.target === two.target) continue;
      const [a, b, c, d] = [positions.get(one.source)!, positions.get(one.target)!, positions.get(two.source)!, positions.get(two.target)!];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) count++;
    }
  return count;
};

/** Lays out hundreds of cards: slow when the whole suite runs at once. */
const SLOW = { timeout: 30_000 };

describe('freeLayouts', () => {
  it('keeps every two cards apart, the room for the links between them kept', () => {
    const graph = component(40, 8);
    const cards = graph.nodes.map((node, at) => ({ id: node.id, ...cardSize(node, 1), x: (at % 7) * 20, y: Math.floor(at / 7) * 20 }));
    const links = graph.edges.map((edge) => ({ source: edge.source, target: edge.target, weight: 1 }));
    const { shape, untangled } = freeLayouts(cards, links, 3);
    expect(shape).not.toBeNull();
    for (const layout of [shape, untangled].filter((found) => found !== null))
      for (const a of cards)
        for (const b of cards) {
          if (a === b) continue;
          const [p, q] = [layout.get(a.id)!, layout.get(b.id)!];
          const apart = Math.abs(p.x - q.x) >= (a.width + b.width) / 2 + 3 - 1e-6 || Math.abs(p.y - q.y) >= (a.height + b.height) / 2 + 3 - 1e-6;
          expect(apart).toBe(true);
        }
  });
});

describe('a big component of a data model, laid out', SLOW, () => {
  it('crosses its links far less than on a grid, in not much more room', () => {
    const graph = component(120, 12);
    const { positions } = placeClusterGrid(graph, { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' });
    // 140 crossings when every card stood in a cell of a grid
    expect(crossings(positions, graph.edges)).toBeLessThan(70);
  });

  it('stands on no grid: hardly two cards on one column or one row', () => {
    for (const size of [5, 20, 60]) {
      const graph = component(size, Math.ceil(size / 10));
      const { positions } = placeClusterGrid(graph, { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' });
      const at = [...positions.values()];
      const aligned = at.filter((p, i) => at.some((q, j) => i !== j && (Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6))).length;
      // every card stood on a column and a row of the grid
      expect(aligned / size, `${size} types`).toBeLessThan(0.1);
    }
  });

  it('takes at most two and a half times the room of its grid', () => {
    const graph = component(200, 20);
    const { positions } = placeClusterGrid(graph, { unit: 1, spacing: 1, gap: 3, groupAttribute: 'cluster' });
    const [xs, ys] = [[...positions.values()].map((at) => at.x), [...positions.values()].map((at) => at.y)];
    // the grid of these cards: some 300 by 310
    expect((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys))).toBeLessThan(2.5 * 300 * 310);
  });
});
