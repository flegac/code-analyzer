import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../../graph/model/graph-node';
import { layerOfNode } from './layer';

const node = (kind: string, problem?: string): GraphNode => {
  const made = new GraphNode(kind);
  made.write('kind', kind);
  if (problem) made.write('problem', problem);
  return made;
};

describe('layerOfNode', () => {
  const layerOf = { field: 1, function: 2 };

  it('binds a node to the sphere of its kind', () => {
    expect(layerOfNode(layerOf, node('function'))).toBe(2);
  });

  it('sends what nothing uses beyond the other spheres', () => {
    expect(layerOfNode(layerOf, node('function', 'unused'))).toBe(3);
  });

  it('leaves free a kind that is bound to no sphere', () => {
    expect(layerOfNode(layerOf, node('class', 'unused'))).toBe(0);
  });
});
