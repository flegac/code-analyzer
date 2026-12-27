import { describe, expect, it } from 'vitest';

import { type CodeGraph, type CodeNode, SCHEMA } from '../../../graph/model/code-graph';
import { createBlock } from '../registry';
import { runPipeline } from '../pipeline';

const node = (id: string): CodeNode => ({ id, kind: 'function', name: id, parent: null });
const graph: CodeGraph = {
  schema: SCHEMA,
  meta: { name: 't' },
  nodes: ['a', 'b', '@scope/pkg', 'c'].map(node),
  edges: [
    { source: 'a', target: 'b', kind: 'calls' },
    { source: 'b', target: 'c', kind: 'calls' },
  ],
};
const run = (mode: string, ids: string[]) => runPipeline(graph, [createBlock('nodes-by-id', { mode, ids })]).graph;

describe('nodes-by-id', () => {
  it('keeps only the listed nodes and the links between them', () => {
    const result = run('keep', ['a', 'b']);
    expect(result.nodes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(result.edges).toHaveLength(1);
  });

  it('drops the listed nodes', () => {
    expect(run('drop', ['b']).nodes.map((n) => n.id)).toEqual(['a', '@scope/pkg', 'c']);
  });

  it('takes ids literally, not as patterns', () => {
    expect(run('keep', ['@scope/pkg']).nodes.map((n) => n.id)).toEqual(['@scope/pkg']);
    expect(run('keep', ['a*']).nodes).toEqual([]);
  });
});
