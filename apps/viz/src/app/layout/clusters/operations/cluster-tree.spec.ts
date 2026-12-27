import { describe, expect, it } from 'vitest';

import { GraphNode } from '../../../graph/model/graph-node';
import { idTree } from '../../../graph/operations/detail-cut';
import { HierarchyClusterStrategy, denseClustersOf, frontierOf, pathTo, upScope } from './cluster-tree';

/** `organism` holds `core` (two files, four functions each) and `web` (one file, three functions), under a lone `organism`. */
const ids = [
  'organism',
  'organism.core',
  'organism.core.a',
  'organism.core.b',
  'organism.web',
  'organism.web.c',
  ...['a', 'b'].flatMap((file) => [0, 1, 2, 3].map((i) => `organism.core.${file}::f${i}`)),
  ...[0, 1, 2].map((i) => `organism.web.c::g${i}`),
];
const tree = idTree(ids);

describe('frontierOf', () => {
  it('goes down through a lone top-level folder to where there are several clusters', () => {
    expect(frontierOf(tree, []).sort()).toEqual(['organism.core', 'organism.web']);
  });

  it('shows the parts inside the scope, and only those', () => {
    expect(frontierOf(tree, ['organism.core']).sort()).toEqual(['organism.core.a', 'organism.core.b']);
    expect(frontierOf(tree, ['organism.core', 'organism.web']).sort()).toEqual(['organism.core.a', 'organism.core.b', 'organism.web.c']);
  });

  it('opens the cluster that holds most of the level, keeping the small ones beside it', () => {
    const forest = idTree([
      'organism',
      'organism.core',
      'organism.web',
      ...[0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [`organism.core::f${i}`, `organism.web::g${i}`]),
      'tests',
      'tests::t0',
      'tests::t1',
    ]);
    expect(frontierOf(forest, []).sort()).toEqual(['organism.core', 'organism.web', 'tests']);
  });

  it('keeps a level shared among several clusters as it is', () => {
    const shared = idTree(['a', 'b', 'c', ...['a', 'b', 'c'].flatMap((x) => [0, 1, 2].map((i) => `${x}::n${i}`))]);
    expect(frontierOf(shared, []).sort()).toEqual(['a', 'b', 'c']);
  });

  it('has no cluster under a leaf', () => {
    expect(frontierOf(tree, ['organism.core.a::f0'])).toEqual([]);
  });

  it('skips the folders that only exist as the ancestor of their content', () => {
    const bare = idTree(['p.q.r.a::f', 'p.q.r.a::g', 'p.q.r.b::f', 'p.q.r.b::g']);
    expect(frontierOf(bare, []).sort()).toEqual(['p.q.r.a', 'p.q.r.b']);
  });

  it('copes with an empty graph', () => {
    expect(frontierOf(idTree([]), [])).toEqual([]);
  });
});

describe('upScope', () => {
  it('goes back to the whole graph from the top level', () => {
    expect(upScope(tree, ['organism.core'])).toEqual([]);
  });

  it('goes up a level from a deeper scope', () => {
    expect(upScope(tree, ['organism.core.a'])).toEqual(['organism.core']);
  });

  it('goes up from several at once', () => {
    expect(upScope(tree, ['organism.core.a', 'organism.core.b'])).toEqual(['organism.core']);
  });

  it('has nothing above the whole graph', () => {
    expect(upScope(tree, [])).toEqual([]);
  });
});

describe('pathTo', () => {
  it('lists the folders holding an id, outermost first', () => {
    expect(pathTo(tree, 'organism.core.a')).toEqual(['organism', 'organism.core', 'organism.core.a']);
  });
});

describe('HierarchyClusterStrategy', () => {
  const strategy = new HierarchyClusterStrategy(new Set(['organism.core', 'organism.web']));
  const group = (id: string) => strategy.apply(new GraphNode(id));

  it('puts a node in the cluster of the level that holds it', () => {
    expect(group('organism.core.a::f1')).toBe('organism.core');
    expect(group('organism.web.c')).toBe('organism.web');
    expect(group('organism.core')).toBe('organism.core');
  });

  it('puts what is outside every cluster in none', () => {
    expect(group('organism')).toBeNull();
    expect(group('elsewhere.x')).toBeNull();
  });

  it('answers the same twice', () => {
    expect(group('organism.core.a::f1')).toBe(group('organism.core.a::f1'));
  });
});

describe('denseClustersOf', () => {
  it('keeps chains of folders as threads and picks the branching groups that are big enough', () => {
    const files = [0, 1, 2, 3, 4, 5].map((i) => `a.b.c.f${i}`);
    const chain = idTree(['a', 'a.b', 'a.b.c', ...files, 'a.x', 'a.x.y', 'a.x.y.z']);
    expect(denseClustersOf(chain, 5)).toEqual(['a.b.c']);
  });

  it('gives no cluster when nothing is big enough', () => {
    expect(denseClustersOf(idTree(['a', 'a.b', 'a.c']), 5)).toEqual([]);
  });
});
