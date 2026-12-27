import { type CodeNode, type NodeKind, TYPE_KINDS } from '../../../graph/model/code-graph';
import type { BlockDefinition, BlockOutput } from '../block';
import { keepNodes } from '../graph-ops';

const CONTAINERS: ReadonlySet<NodeKind> = new Set(['package', 'module']);

/**
 * Reads the code as if every object were inlined in one big module: folders, files and imports disappear and only the
 * types, the data and the operations remain, with the links between them.
 */
const objects: BlockDefinition = {
  type: 'objects',
  label: 'Objects only',
  group: 'filter',
  description: 'Drops folders, files and imports: the graph holds the real objects of the code (types, data, operations) as if they sat in a single module. Only the ownership of a member by its type remains.',
  defaults: {},
  fields: [],
  apply: (graph): BlockOutput => {
    const objectsOnly = keepNodes(graph, (node) => !CONTAINERS.has(node.kind));
    const types = new Set(objectsOnly.nodes.filter((node) => TYPE_KINDS.has(node.kind)).map((node) => node.id));
    const members = new Set(objectsOnly.nodes.filter((node) => node.parent && types.has(node.parent) && !TYPE_KINDS.has(node.kind)).map((node) => node.id));
    const ownedByType = (node: CodeNode): boolean => members.has(node.id);
    const kept = {
      ...objectsOnly,
      nodes: objectsOnly.nodes.map((node) => (node.parent && !ownedByType(node) ? { ...node, parent: null } : node)),
      edges: objectsOnly.edges.filter((edge) => edge.kind !== 'imports' && (edge.kind !== 'contains' || (types.has(edge.source) && members.has(edge.target)))),
    };
    return { graph: kept, info: `${graph.nodes.length - kept.nodes.length} containers removed` };
  },
};

export const OBJECT_BLOCKS: readonly BlockDefinition[] = [objects];
