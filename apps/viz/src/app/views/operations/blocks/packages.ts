import type { CodeEdge, CodeGraph } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput } from '../block';
import { keepNodes } from '../graph-ops';

/**
 * Drops the folders that hold only other folders (`apps`, `src`...): they carry no file, so they say nothing the sub-projects
 * and the folders with files do not. What they held goes up to the nearest folder kept, or stands alone, so that no
 * project contains another one. Folders closed by the level of detail stand in for what they hold and stay.
 */
export function withoutEmptyPackages(graph: CodeGraph): { graph: CodeGraph; removed: number } {
  const filled = new Set<string>();
  for (const node of graph.nodes) if (node.parent && node.kind !== 'package') filled.add(node.parent);
  const empty = new Set(
    graph.nodes.filter((node) => node.kind === 'package' && !filled.has(node.id) && node.attrs?.['collapsed'] !== true).map((node) => node.id),
  );
  if (empty.size === 0) return { graph, removed: 0 };

  const before = new Map(graph.nodes.map((node) => [node.id, node.parent ?? null] as const));
  const kept = keepNodes(graph, (node) => !empty.has(node.id));
  const moved = kept.nodes.filter((node) => node.parent && node.parent !== before.get(node.id));
  const links: CodeEdge[] = moved.map((node) => ({ source: node.parent as string, target: node.id, kind: 'contains' }));
  return { graph: { ...kept, edges: [...kept.edges, ...links] }, removed: empty.size };
}

const emptyPackages: BlockDefinition = {
  type: 'empty-packages',
  label: 'Folders with files only',
  group: 'filter',
  description:
    'Drops the folders that hold only other folders (apps, src...): the sub-projects and the folders with files are enough, ' +
    'and no project then contains another one.',
  defaults: {},
  fields: [],
  apply: (graph): BlockOutput => {
    const { graph: result, removed } = withoutEmptyPackages(graph);
    return { graph: result, info: removed === 0 ? 'no empty folder' : `${removed} empty folders dropped` };
  },
};

export const PACKAGE_BLOCKS: readonly BlockDefinition[] = [emptyPackages];
