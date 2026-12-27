import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeNode, NodeKind } from '../../../graph/model/code-graph';
import { withoutEmptyPackages } from './packages';
import { graphOf } from '../../../../testing/fixtures';

const node = (id: string, kind: NodeKind, parent: string | null, extra: Partial<CodeNode> = {}): CodeNode => ({ id, kind, name: id, parent, ...extra });
const contains = (source: string, target: string): CodeEdge => ({ source, target, kind: 'contains' });

describe('withoutEmptyPackages', () => {
  const g = graphOf(
    [
      node('apps', 'package', null),
      node('apps.viz', 'package', 'apps'),
      node('apps.viz.src', 'package', 'apps.viz'),
      node('apps.viz.src.main', 'module', 'apps.viz.src'),
      node('apps.api', 'package', 'apps'),
      node('apps.api.lib', 'module', 'apps.api'),
    ],
    [contains('apps', 'apps.viz'), contains('apps.viz', 'apps.viz.src'), contains('apps.viz.src', 'apps.viz.src.main'), contains('apps', 'apps.api'), contains('apps.api', 'apps.api.lib')],
  );

  it('drops the folders holding only folders, the ones with files stay', () => {
    const { graph: result, removed } = withoutEmptyPackages(g);
    expect(removed).toBe(2);
    expect(result.nodes.map((n) => n.id).sort()).toEqual(['apps.api', 'apps.api.lib', 'apps.viz.src', 'apps.viz.src.main']);
  });

  it('leaves no project inside another one: the survivors stand alone', () => {
    const { graph: result } = withoutEmptyPackages(g);
    expect(result.nodes.find((n) => n.id === 'apps.api')?.parent).toBeNull();
    expect(result.nodes.find((n) => n.id === 'apps.viz.src')?.parent).toBeNull();
    expect(result.edges.filter((e) => e.kind === 'contains').map((e) => `${e.source}>${e.target}`).sort()).toEqual([
      'apps.api>apps.api.lib',
      'apps.viz.src>apps.viz.src.main',
    ]);
  });

  it('keeps a folder closed by the level of detail, which stands for what it holds', () => {
    const closed = graphOf([node('a', 'package', null, { attrs: { collapsed: true } })], []);
    expect(withoutEmptyPackages(closed).removed).toBe(0);
  });
});
