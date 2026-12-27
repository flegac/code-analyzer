import { describe, expect, it } from 'vitest';
import type { CodeGraph } from '../../../graph/model/code-graph';
import { OBJECT_BLOCKS } from './objects';

const graph = {
  schema: 'code-graph/3',
  nodes: [
    { id: 'm', kind: 'module' },
    { id: 'm::A', kind: 'class', parent: 'm' },
    { id: 'm::A.f', kind: 'field', parent: 'm::A' },
    { id: 'n::g', kind: 'function', parent: 'n' },
    { id: 'n', kind: 'module' },
  ],
  edges: [
    { source: 'n', target: 'm', kind: 'imports' },
    { source: 'n::g', target: 'm::A.f', kind: 'writes' },
    { source: 'm', target: 'm::A', kind: 'contains' },
    { source: 'm::A', target: 'm::A.f', kind: 'contains' },
  ],
} as unknown as CodeGraph;

describe('objects block', () => {
  const result = OBJECT_BLOCKS[0].apply(graph, {}) as { graph: CodeGraph };

  it('removes modules, imports and the links of the containers', () => {
    expect(result.graph.nodes.map((node) => node.id)).toEqual(['m::A', 'm::A.f', 'n::g']);
    expect(result.graph.edges.map((edge) => edge.kind)).toEqual(['writes', 'contains']);
  });

  it('keeps only the ownership of a member by its type', () => {
    expect(result.graph.edges.filter((edge) => edge.kind === 'contains')).toEqual([{ source: 'm::A', target: 'm::A.f', kind: 'contains' }]);
  });

  it('leaves no parent pointing to a removed container', () => {
    expect(result.graph.nodes.every((node) => !node.parent || node.parent === 'm::A')).toBe(true);
  });
});
