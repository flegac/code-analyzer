import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { groupTables } from './table-groups';

const table = (name: string): CodeNode => ({ id: `db::public.${name}`, kind: 'table', name, parent: 'db::public' });
const reference = (source: string, target: string): CodeEdge => ({ source: `db::public.${source}`, target: `db::public.${target}`, kind: 'references' });

describe('groupTables', () => {
  it('makes no cluster of a single table', () => {
    const graph: CodeGraph = {
      schema: 'code-graph/3',
      meta: { name: 'db', domain: 'database' },
      nodes: [{ id: 'db::public', kind: 'schema', name: 'public' }, ...['orders', 'customers', 'lines', 'log'].map(table)],
      edges: [reference('orders', 'customers'), reference('lines', 'orders')],
    };
    const { graph: grouped, groups } = groupTables(graph);
    const clusterOf = (name: string) => grouped.nodes.find((node) => node.name === name)?.attrs?.['cluster'];
    expect(clusterOf('orders')).toBeDefined();
    expect(clusterOf('orders')).toBe(clusterOf('customers'));
    // the only table bound to nothing would be a group of its own
    expect(clusterOf('log')).toBeUndefined();
    expect(groups).toBe(1);
  });
});
