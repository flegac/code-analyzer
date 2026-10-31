import { Injectable, inject, signal } from '@angular/core';

import {
  AttributeClusterStrategy,
  type ClusterStrategy,
  DepthClusterStrategy,
} from '../core/cluster/cluster-strategy';
import { WardClusterStrategy } from '../core/cluster/ward-cluster-strategy';
import { GraphService } from './graph.service';

/** What the cluster settings show; kept here so it survives panel changes and tab switches. */
export interface ClusterState {
  /** Which control decided the colour groups last. */
  groupBy: 'depth' | 'attribute' | 'ward';
  attribute: string | null;
  colorDepth: number;
  colorClusters: number;
  collapseDepth: number;
}

export const DEFAULT_CLUSTER_STATE: ClusterState = {
  groupBy: 'depth',
  attribute: null,
  colorDepth: 3,
  colorClusters: 5,
  collapseDepth: 5,
};

@Injectable({ providedIn: 'root' })
export class ClusterService {
  private readonly graphs = inject(GraphService);

  readonly state = signal<ClusterState>(DEFAULT_CLUSTER_STATE);

  /** Decides node colors. */
  readonly groupStrategy = signal<ClusterStrategy>(new DepthClusterStrategy(DEFAULT_CLUSTER_STATE.colorDepth));
  /** Decides which nodes are kept apart by the cluster force. */
  readonly collapseStrategy = signal<ClusterStrategy>(new DepthClusterStrategy(DEFAULT_CLUSTER_STATE.collapseDepth));

  groupByDepth(depth: number): void {
    this.state.update((state) => ({ ...state, groupBy: 'depth', attribute: null, colorDepth: depth }));
    this.groupStrategy.set(new DepthClusterStrategy(depth));
  }

  groupByAttribute(attribute: string | null): void {
    if (attribute === null) {
      this.groupByDepth(this.state().colorDepth);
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
        : new DepthClusterStrategy(state.colorDepth),
    );
    this.collapseStrategy.set(new DepthClusterStrategy(state.collapseDepth));
  }
}
