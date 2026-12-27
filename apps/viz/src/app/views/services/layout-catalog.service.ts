import { Injectable, inject } from '@angular/core';

import { applyLayout, captureLayout, type LayoutDocument } from '../operations/layout-document';
import { ApiService } from '../../workspace/services/api.service';
import { ClusterService } from '../../layout/clusters/services/cluster.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { PipelineService } from './pipeline.service';
import { YamlCatalog } from './yaml-catalog';

/** The placements the server keeps as yaml files: how the nodes and the clusters are laid out in 3D. */
@Injectable({ providedIn: 'root' })
export class LayoutCatalogService extends YamlCatalog<LayoutDocument> {
  protected readonly api = inject(ApiService).layouts;
  private readonly pipeline = inject(PipelineService);
  private readonly physics = inject(PhysicsService);
  private readonly clusters = inject(ClusterService);

  protected show(layout: LayoutDocument): void {
    const applied = applyLayout(layout, this.pipeline.effectiveBlocks(), this.physics.config());
    this.pipeline.blocks.set(applied.blocks);
    this.pipeline.hiddenEdgeKinds.set(new Set());
    this.clusters.restore(applied.cluster);
    this.physics.config.set(applied.physics);
  }

  protected capturing(name: string, description: string | undefined): LayoutDocument {
    return captureLayout(name, description ?? '', {
      blocks: this.pipeline.effectiveBlocks(),
      cluster: this.clusters.state(),
      physics: this.physics.config(),
    });
  }
}
