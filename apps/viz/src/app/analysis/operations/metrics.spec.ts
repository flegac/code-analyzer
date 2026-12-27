import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../graph/model/graph-node';
import { ClosenessCentrality } from './closeness-centrality';
import { CycleCounter } from './cycle-counter';

describe('CycleCounter', () => {
  it('counts the cycles each node belongs to', () => {
    const counter = new CycleCounter({ a: ['b'], b: ['c'], c: ['a'], d: ['a'] });

    expect(counter.valueOf(new GraphNode('a'))).toBe(1);
    expect(counter.valueOf(new GraphNode('d'))).toBe(0);
  });
});

describe('ClosenessCentrality', () => {
  it('scores nodes that reach others quickly higher', () => {
    const centrality = new ClosenessCentrality({ a: ['b', 'c'], b: [], c: [] });

    expect(centrality.valueOf(new GraphNode('a'))).toBeGreaterThan(centrality.valueOf(new GraphNode('b')));
  });
});
