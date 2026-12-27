import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import {
  AttributeClusterStrategy,
  type ClusterStrategy,
  DepthClusterStrategy,
} from '../operations/cluster-strategy';
import { HierarchyClusterStrategy } from '../operations/cluster-tree';
import { WardClusterStrategy } from '../operations/ward-cluster-strategy';
import { type ClusterState, DEFAULT_CLUSTER_STATE } from '../../../views/model/cluster-state';
import { GraphService } from '../../../graph/services/graph.service';

export type { ClusterState };

@Injectable({ providedIn: 'root' })
export class ClusterService {
  private readonly graphs = inject(GraphService);

  readonly state = signal<ClusterState>(DEFAULT_CLUSTER_STATE);

  /** The clusters of the level being looked at (see the focus service), what the hierarchy grouping puts the nodes in. */
  readonly frontier = signal<ReadonlySet<string>>(new Set());

  /** Decides node colors. */
  readonly groupStrategy = signal<ClusterStrategy>(new HierarchyClusterStrategy(new Set()));
  /** Decides which nodes are kept apart by the cluster force. */
  readonly collapseStrategy = signal<ClusterStrategy>(new DepthClusterStrategy(DEFAULT_CLUSTER_STATE.collapseDepth));

  constructor() {
    effect(() => {
      const frontier = this.frontier();
      untracked(() => {
        if (this.state().groupBy === 'hierarchy') this.groupStrategy.set(new HierarchyClusterStrategy(frontier));
      });
    });
  }

  /** Groups the nodes by the level of the hierarchy being looked at: folders, then what is in them as they are opened. */
  groupByHierarchy(): void {
    this.state.update((state) => ({ ...state, groupBy: 'hierarchy', attribute: null }));
    this.groupStrategy.set(new HierarchyClusterStrategy(this.frontier()));
  }

  groupByDepth(depth: number): void {
    this.state.update((state) => ({ ...state, groupBy: 'depth', attribute: null, colorDepth: depth }));
    this.groupStrategy.set(new DepthClusterStrategy(depth));
  }

  groupByAttribute(attribute: string | null): void {
    if (attribute === null) {
      this.groupByHierarchy();
      return;
    }
    this.state.update((state) => ({ ...state, groupBy: 'attribute', attribute }));
    this.groupStrategy.set(new AttributeClusterStrategy(attribute));
  }

  groupByWard(clusterCount: number): void {
    this.state.update((state) => ({ ...state, groupBy: 'ward', attribute: null, colorClusters: clusterCount }));
    this.groupStrategy.set(new WardClusterStrategy(this.graphs.nodes(), clusterCount));
  }

  collapseByDepth(depth: number): void {
    this.state.update((state) => ({ ...state, collapseDepth: depth }));
    this.collapseStrategy.set(new DepthClusterStrategy(depth));
  }

  collapseByWard(clusterCount: number): void {
    this.collapseStrategy.set(new WardClusterStrategy(this.graphs.nodes(), clusterCount));
  }

  reset(): void {
    this.restore(DEFAULT_CLUSTER_STATE);
  }

  /** Back to a saved state; a Ward grouping depends on node positions, so it comes back as a depth grouping. */
  restore(state: ClusterState): void {
    this.state.set(state.groupBy === 'ward' ? { ...state, groupBy: 'depth' } : state);
    this.groupStrategy.set(
      state.groupBy === 'attribute' && state.attribute !== null
        ? new AttributeClusterStrategy(state.attribute)
        : state.groupBy === 'hierarchy'
          ? new HierarchyClusterStrategy(this.frontier())
          : new DepthClusterStrategy(state.colorDepth),
    );
    this.collapseStrategy.set(new DepthClusterStrategy(state.collapseDepth));
  }
}
