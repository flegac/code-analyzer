import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeNode, NodeKind } from '../../../graph/model/code-graph';
import { definitionOf } from '../registry';
import { graphOf } from '../../../../testing/fixtures';

const node = (id: string, kind: NodeKind, attrs: CodeNode['attrs'] = {}): CodeNode => ({ id, kind, name: id, parent: null, attrs });
const edge = (source: string, target: string, kind: CodeEdge['kind']): CodeEdge => ({ source, target, kind });

describe('the filters of the kinds', () => {
  const g = graphOf(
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
