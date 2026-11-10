import type { NodeKind } from '../../graph/code-graph';
import type { BlockDefinition, BlockOutput } from '../block';
import { keepEdges, keepNodes } from '../graph-ops';

const CONTAINERS: ReadonlySet<NodeKind> = new Set(['package', 'module']);

/**
 * Reads the code as if every object were inlined in one big module: folders, files and imports disappear and only the
 * types, the data and the operations remain, with the links between them.
 */
const objects: BlockDefinition = {
  type: 'objects',
  label: 'Objects only',
  group: 'filter',
  description: 'Drops folders, files and imports: the graph holds the real objects of the code (types, data, operations) as if they sat in a single module.',
  defaults: {},
  fields: [],
  apply: (graph): BlockOutput => {
    const kept = keepEdges(
      keepNodes(graph, (node) => !CONTAINERS.has(node.kind)),
      (edge) => edge.kind !== 'imports',
    );
    return { graph: kept, info: `${graph.nodes.length - kept.nodes.length} containers removed` };
  },
};

export const OBJECT_BLOCKS: readonly BlockDefinition[] = [objects];
