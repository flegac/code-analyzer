import { Injectable, inject } from '@angular/core';

import { type FilterDocument, applyFilter, captureFilter } from '../operations/filter-document';
import { ApiService } from '../../workspace/services/api.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';
import { YamlCatalog } from './yaml-catalog';

/** The filters the server keeps as yaml files: which nodes, links and labels the view shows. */
@Injectable({ providedIn: 'root' })
export class FilterCatalogService extends YamlCatalog<FilterDocument> {
  protected readonly api = inject(ApiService).filters;
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);

  protected show(filter: FilterDocument): void {
    const applied = applyFilter(filter, this.pipeline.effectiveBlocks(), this.kinds());
    this.pipeline.blocks.set(applied.blocks);
    this.pipeline.hiddenEdgeKinds.set(new Set());
    this.pipeline.hideTests.set(applied.hideTests);
    this.visual.patch({ text: { isVisible: applied.labels.nodes }, links: { hierarchy: { isVisible: applied.hierarchyLinks } } });
    this.physics.patch({ showClusterNames: applied.labels.clusters });
  }

  protected capturing(name: string, description: string | undefined): FilterDocument {
    const { text, links } = this.visual.config();
    return captureFilter(
      name,
      description,
      { blocks: this.pipeline.effectiveBlocks(), hierarchyLinks: links.hierarchy.isVisible, hideTests: this.pipeline.hideTests(), labels: { nodes: text.isVisible, clusters: this.physics.config().showClusterNames } },
      this.kinds(),
    );
  }

  private kinds() {
    return { nodes: [...this.pipeline.nodeKinds().keys()], edges: this.pipeline.edgeKinds() };
  }
}
