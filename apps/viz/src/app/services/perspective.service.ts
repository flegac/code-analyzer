import { Injectable, inject, signal } from '@angular/core';

import type { Block } from '../core/pipeline/block';
import { BASE_PHYSICS, BASE_VISUAL, PERSPECTIVES, type Perspective } from '../core/perspectives';
import { createBlock, stageOfBlock } from '../core/pipeline/registry';
import { deepMerge } from '../core/util/deep-merge';
import { PhysicsService } from './physics.service';
import { PipelineService } from './pipeline.service';
import { VisualService } from './visual.service';

/** Applies a perspective: replaces the relations, the type styles and the layout in one go; the filters stay. */
@Injectable({ providedIn: 'root' })
export class PerspectiveService {
  private readonly pipeline = inject(PipelineService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);

  readonly perspectives = PERSPECTIVES;
  /** The perspective chosen last; editing the pipeline afterwards does not unset it. */
  readonly active = signal<string | null>(null);

  apply(id: string): void {
    const perspective = PERSPECTIVES.find((candidate) => candidate.id === id);
    if (!perspective) return;
    this.pipeline.blocks.set(blocksOf(perspective, this.pipeline.blocksIn('filter')));
    this.visual.patch(deepMerge(BASE_VISUAL, perspective.visual));
    this.physics.patch({ ...BASE_PHYSICS, ...perspective.physics });
    this.active.set(id);
  }
}

function blocksOf(perspective: Perspective, filters: readonly Block[]) {
  const relations = [
    createBlock('node-kinds', { kinds: [...perspective.nodeKinds] }),
    createBlock('edge-kinds', { kinds: [...perspective.edgeKinds] }),
    ...(perspective.blocks ?? []).map(({ type, params }) => createBlock(type, params)),
  ];
  return [...relations, ...(filters.length > 0 ? filters : [createBlock('hide-external')])].sort(
    (a, b) => Number(stageOfBlock(a.type) === 'filter') - Number(stageOfBlock(b.type) === 'filter'),
  );
}
