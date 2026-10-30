import { describe, expect, it } from 'vitest';

import { buildTree, nodeIds } from './tree';

describe('tree', () => {
  const tree = buildTree(['a', 'a.b', 'a.c.d', 'e']);

  it('nests nodes by dotted path', () => {
    expect(tree.map((node) => node.path)).toEqual(['a', 'e']);
    expect(tree[0].children.map((node) => node.path)).toEqual(['a.b', 'a.c']);
  });

  it('only lists real graph nodes', () => {
    expect(nodeIds(tree[0])).toEqual(['a', 'a.b', 'a.c.d']);
  });
});
