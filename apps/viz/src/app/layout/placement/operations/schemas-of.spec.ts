import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { schemasOf } from './place-projects';

const node = (id: string, kind: CodeNode['kind'], parent?: string, name = id): CodeNode => ({ id, kind, name, ...(parent ? { parent } : {}), attrs: {} });

describe('schemasOf', () => {
  const graph = (domain: string | undefined, nodes: CodeNode[]): CodeGraph => ({ schema: 'code-graph/3', meta: { name: 'db', ...(domain ? { domain } : {}) }, nodes, edges: [] });

  it('puts each table, and its columns, in the schema it stands in, even when the schema node is gone', () => {
    const schemas = schemasOf(graph('database', [node('raw::hub_a', 'table', 'raw', 'hub_a'), node('raw::hub_a/id', 'column', 'raw::hub_a'), node('mart::dim', 'view', 'mart', 'dim')]));
    expect(schemas.get('raw::hub_a')).toBe('raw');
    expect(schemas.get('raw::hub_a/id')).toBe('raw');
    expect(schemas.get('mart::dim')).toBe('mart');
  });

  it('reads the name of the schema from its node when it is there', () => {
    const schemas = schemasOf(graph('database', [node('s1', 'schema', undefined, 'sales'), node('s1::t', 'table', 's1', 't')]));
    expect(schemas.get('s1::t')).toBe('sales');
  });

  it('is empty for code', () => {
    expect(schemasOf(graph(undefined, [node('a::t', 'table', 'a')])).size).toBe(0);
  });
});
