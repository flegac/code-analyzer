import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { definitionOf } from '../registry';

const node = (id: string, kind: NodeKind, attrs: CodeNode['attrs'] = {}): CodeNode => ({ id, kind, name: id, parent: null, attrs });
const edge = (source: string, target: string, kind: CodeEdge['kind']): CodeEdge => ({ source, target, kind });
const graph = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph =>
  ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges }) as CodeGraph;

describe('the filters of the kinds', () => {
  const g = graph(
    [node('f', 'function'), node('g', 'function'), node('proposed', 'interface', { stereotype: 'interface' }), node('i', 'interface')],
    [edge('f', 'proposed', 'uses'), edge('proposed', 'g', 'backs'), edge('f', 'g', 'imports')],
  );

  it('leave the proposed interfaces alone, and the links made to and from them', () => {
    const nodes = definitionOf('node-kinds')!.apply(g, { kinds: ['function'] });
    const result = definitionOf('edge-kinds')!.apply('graph' in nodes ? nodes.graph : nodes, { kinds: ['calls'] });
    const kept = 'graph' in result ? result.graph : result;
    expect(kept.nodes.map((n) => n.id)).toEqual(['f', 'g', 'proposed']);
    expect(kept.edges.map((e) => e.kind)).toEqual(['uses', 'backs']);
  });
});
