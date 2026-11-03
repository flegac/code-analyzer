import { Injectable, inject } from '@angular/core';

import type { CodeGraph } from '../core/graph/code-graph';
import { type Placement, type PlacementOptions, placeGraph } from '../core/layout/placement';
import type { PhysicsConfig } from '../core/visual-config';
import { ViewportService } from './viewport.service';
import { ClusterService } from './cluster.service';
import { FilterService } from './filter.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';

/** Room between two spheres, in node radii. */
const GAP = 1.5;

/** Where every node of the graph shown stands; worked out again only when the graph or the settings change. */
@Injectable({ providedIn: 'root' })
export class PlacementService {
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);
  private readonly filter = inject(FilterService);
  private readonly viewport = inject(ViewportService);
  private shownMemo: { source: CodeGraph; relation: object | null; graph: CodeGraph } | null = null;
  private memo: { graph: CodeGraph; signature: string; placement: Placement } | null = null;

  placement(config: PhysicsConfig): Placement | null {
    const source = this.pipeline.result()?.graph;
    if (!source) return null;
    const graph = this.shown(source);

    const unit = this.visual.expectedRadius();
    const { attribute, groupBy } = this.clusters.state();
    const options: PlacementOptions = {
      systems: config.constraints.systems,
      depth: config.constraints.sphericalDepth,
      unit,
      gap: GAP * unit * config.constraints.clusterSpacing,
      flat: config.constraints.flatClusters,
      aspect: this.viewport.aspect(),
      minSize: config.clusterMinSize,
      layerOf: config.constraints.layerOf,
      groupAttribute: groupBy === 'attribute' ? attribute : null,
      subgroupAttribute: groupBy === 'attribute' ? config.constraints.subAttribute : null,
    };
    const signature = JSON.stringify(options);
    if (this.memo?.graph === graph && this.memo.signature === signature) return this.memo.placement;

    const placement = placeGraph(graph, options);
    this.memo = { graph, signature, placement };
    return placement;
  }

  /** Only the nodes the view draws take room: those no relation reaches are left out of the graph. */
  private shown(source: CodeGraph): CodeGraph {
    const relation = this.filter.relation();
    const hierarchy = this.filter.hierarchy();
    if (!relation || !hierarchy) return source;
    if (this.shownMemo?.source === source && this.shownMemo.relation === relation) return this.shownMemo.graph;

    const ids = new Set([...relation.nodes, ...hierarchy.nodes]);
    const graph: CodeGraph = {
      ...source,
      nodes: source.nodes.filter((node) => ids.has(node.id)),
      edges: source.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
    };
    this.shownMemo = { source, relation, graph };
    return graph;
  }
}
