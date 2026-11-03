import { Injectable, inject } from '@angular/core';

import type { CodeGraph } from '../core/graph/code-graph';
import { type Placement, type PlacementOptions, placeGraph } from '../core/layout/placement';
import type { PhysicsConfig } from '../core/visual-config';
import { ClusterService } from './cluster.service';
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
  private memo: { graph: CodeGraph; signature: string; placement: Placement } | null = null;

  placement(config: PhysicsConfig): Placement | null {
    const graph = this.pipeline.result()?.graph;
    if (!graph) return null;

    const unit = this.visual.expectedRadius();
    const { attribute, groupBy } = this.clusters.state();
    const options: PlacementOptions = {
      systems: config.constraints.systems,
      depth: config.constraints.sphericalDepth,
      unit,
      gap: GAP * unit,
      minSize: config.clusterMinSize,
      layerOf: config.constraints.layerOf,
      groupAttribute: groupBy === 'attribute' ? attribute : null,
    };
    const signature = JSON.stringify(options);
    if (this.memo?.graph === graph && this.memo.signature === signature) return this.memo.placement;

    const placement = placeGraph(graph, options);
    this.memo = { graph, signature, placement };
    return placement;
  }
}
