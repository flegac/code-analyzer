import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode, NodeKind } from '../../graph/code-graph';
import { gatherDataClasses } from './data-classes';
import { clusterByStructure } from './structure';

const node = (id: string, kind: NodeKind, parent: string | null): CodeNode => ({ id, kind, name: id.split('::').pop(), parent, attrs: {} });
const graph = (nodes: CodeNode[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 }, nodes, edges: [] }) as CodeGraph;

describe('clusterByStructure', () => {
  const g = graph([
    node('src', 'package', null),
    node('src::a', 'module', 'src'),
    node('src::a::run', 'function', 'src::a'),
    node('src::a::Mesh', 'class', 'src::a'),
    node('src::a::Mesh::size', 'field', 'src::a::Mesh'),
    node('q', 'module', null),
    node('q::total', 'function', 'q'),
  ]);

  it('clusters by the folder of the file, with the file as the group', () => {
    const { graph: result, clusters } = clusterByStructure(g);
    const attrs = (id: string) => result.nodes.find((n) => n.id === id)?.attrs;
    expect(clusters).toBe(2);
    expect(attrs('src::a::Mesh::size')).toMatchObject({ cluster: 'src', clusterName: 'src', subcluster: 'src::a', subclusterName: 'a' });
    expect(attrs('src')).toMatchObject({ cluster: 'src' });
  });

  it('makes a cluster of a file that has no folder, without a group', () => {
    const attrs = clusterByStructure(g).graph.nodes.find((n) => n.id === 'q::total')?.attrs;
    expect(attrs).toMatchObject({ cluster: 'q' });
    expect(attrs?.['subcluster']).toBeUndefined();
  });

  it('gives the classes of the clusters the real names', () => {
    const { graph: clustered } = clusterByStructure(g);
    const { graph: result } = gatherDataClasses(clustered, new Set(['field']), new Set(['function']));
    expect(result.nodes.find((n) => n.id === 'model.src.src::a')?.name).toBe('a');
    expect(result.nodes.find((n) => n.id === 'service.q')?.name).toBe('q');
  });
});
