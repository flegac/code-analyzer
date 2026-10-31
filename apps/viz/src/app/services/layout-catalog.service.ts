import { Injectable, inject } from '@angular/core';

import { applyLayout, captureLayout, type LayoutDocument } from '../core/layouts/layout-document';
import { ApiService } from './api.service';
import { PhysicsService } from './physics.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';
import { YamlCatalog } from './yaml-catalog';

/** The layouts the server keeps as yaml files: configurations of the whole view (blocks, look, placement). */
@Injectable({ providedIn: 'root' })
export class LayoutCatalogService extends YamlCatalog<LayoutDocument> {
  protected readonly api = inject(ApiService).layouts;
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);

  protected show(layout: LayoutDocument): void {
    const applied = applyLayout(layout, this.pipeline.blocks());
    this.pipeline.blocks.set(applied.blocks);
    this.pipeline.libraries.set(applied.libraries);
    this.visual.patch(applied.visual);
    this.physics.patch(applied.physics);
  }

  protected capturing(name: string, description: string | undefined): LayoutDocument {
    return captureLayout(name, description ?? '', {
      blocks: this.pipeline.blocks(),
      libraries: this.pipeline.libraries(),
      visual: this.visual.config(),
      physics: this.physics.config(),
    });
  }
}
