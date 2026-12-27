import { describe, expect, it } from 'vitest';

import type { CodeGraph } from '../../../graph/model/code-graph';
import { graphHash, moved } from './placement-memory';

const graph = (width: number): CodeGraph => ({
  schema: 'code-graph/3',
  meta: { name: 'db', domain: 'database' },
  nodes: [{ id: 'a', kind: 'table', attrs: { cardWidth: width } }, { id: 'b', kind: 'table' }],
  edges: [{ source: 'a', target: 'b', kind: 'references' }],
});

describe('graphHash', () => {
  it('is the same for the same graph, another when anything a placement reads changes', () => {
    expect(graphHash(graph(10))).toBe(graphHash(graph(10)));
    expect(graphHash(graph(11))).not.toBe(graphHash(graph(10)));
  });
});

describe('moved', () => {
  it('tells a placement in which a node moved from one where none did', () => {
    const before = new Map([['a', { x: 0, y: 0, z: 0 }]]);
    expect(moved(before, new Map([['a', { x: 0.0001, y: 0, z: 0 }]]), 0.001)).toBe(false);
    expect(moved(before, new Map([['a', { x: 1, y: 0, z: 0 }]]), 0.001)).toBe(true);
    expect(moved(before, new Map([['b', { x: 0, y: 0, z: 0 }]]), 0.001)).toBe(true);
  });
});
