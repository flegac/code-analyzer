import { coneTree } from './cone-tree';
import { layerTree } from './layer-tree';
import type { Placement, PlacementOptions } from './placement';
import type { CodeGraph } from '../../../graph/model/code-graph';

/** Hangs the folders, files and types of a graph from the top, the brothers in the order of their uses: nothing is simulated. */
export function placeTreeGraph(graph: CodeGraph, options: PlacementOptions): Placement {
  const { unit } = options;
  const ids = graph.nodes.map((node) => node.id);
  const uses = graph.edges.filter((edge) => edge.kind !== 'contains').map((edge) => ({ source: edge.source, target: edge.target, weight: edge.count ?? 1 }));
  const positions =
    options.tree === 'layer'
      ? layerTree(ids, uses, { levelGap: unit * 70, leaf: unit * 12, row: unit * 10 })
      : coneTree(ids, uses, { levelGap: unit * 40, leaf: unit * 6, row: unit * 8, slope: 0.3 });
  return {
    kind: 'whole',
    systems: [],
    solarClusters: [],
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: () => undefined,
    blockOf: () => undefined,
    positionOf: (id) => positions.get(id),
  };
}
