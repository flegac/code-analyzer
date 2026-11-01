import { Injectable, computed, effect, inject, signal } from '@angular/core';

import { frontierOf, pathTo, upScope } from '../core/cluster/cluster-tree';
import { idTree } from '../core/pipeline/detail-cut';
import { ClusterService } from './cluster.service';
import { PipelineService } from './pipeline.service';
import { ProjectService } from './project.service';

/**
 * Looks at the clusters level by level. The clusters of a level are the parts of the hierarchy (folders, then files,
 * then classes) directly inside what is open; opening some of them narrows the view to what is inside them, drops
 * the rest, and shows the parts inside them as the new clusters. The level of detail then applies to what is left.
 */
@Injectable({ providedIn: 'root' })
export class ClusterFocusService {
  private readonly pipeline = inject(PipelineService);
  private readonly projects = inject(ProjectService);
  private readonly clusters = inject(ClusterService);

  /** What is open: folders, files or classes; none for the whole graph. */
  readonly scope = this.pipeline.focus;
  /** Asks the scene to fit the camera once the new view has settled. */
  readonly fitRequest = signal(0);

  private readonly tree = computed(() => {
    const project = this.projects.project();
    return project ? idTree(project.graph.nodes.map((node) => node.id)) : null;
  });

  /** The clusters of the level being looked at. */
  readonly frontier = computed(() => {
    const tree = this.tree();
    return new Set(tree ? frontierOf(tree, this.scope()) : []);
  });

  /** Where the view is in the hierarchy: the chain of folders down to what is open, outermost first. */
  readonly path = computed(() => {
    const tree = this.tree();
    const [first] = this.scope();
    return tree && first ? pathTo(tree, first) : [];
  });

  constructor() {
    effect(() => this.clusters.frontier.set(this.frontier()));
  }

  /** The clusters directly inside `id`, biggest first: the same list at every level, so that the hierarchy can be walked down. */
  childrenOf(id: string): { id: string; size: number }[] {
    const tree = this.tree();
    if (!tree) return [];
    return frontierOf(tree, [id])
      .map((child) => ({ id: child, size: tree.get(child)?.size ?? 0 }))
      .sort((a, b) => b.size - a.size || a.id.localeCompare(b.id));
  }

  /** The clusters of the level being looked at, biggest first. */
  readonly topLevel = computed(() => {
    const tree = this.tree();
    return [...this.frontier()]
      .map((id) => ({ id, size: tree?.get(id)?.size ?? 0 }))
      .sort((a, b) => b.size - a.size || a.id.localeCompare(b.id));
  });

  /** Narrows the view to these clusters, and shows the ones inside them. */
  open(groups: readonly string[]): void {
    if (groups.length === 0) return;
    this.pipeline.setFocus(groups);
    this.fitRequest.update((count) => count + 1);
  }

  /** One level up. */
  up(): void {
    const tree = this.tree();
    if (!tree) return;
    this.pipeline.setFocus(upScope(tree, this.scope()));
    this.fitRequest.update((count) => count + 1);
  }

  /** Back to the whole graph. */
  reset(): void {
    this.pipeline.setFocus([]);
    this.fitRequest.update((count) => count + 1);
  }
}
