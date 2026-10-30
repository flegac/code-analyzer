import { Injectable, inject, signal } from '@angular/core';

import {
  AttributeClusterStrategy,
  type ClusterStrategy,
  DepthClusterStrategy,
} from '../core/cluster/cluster-strategy';
import { WardClusterStrategy } from '../core/cluster/ward-cluster-strategy';
import { GraphService } from './graph.service';

@Injectable({ providedIn: 'root' })
export class ClusterService {
  private readonly graphs = inject(GraphService);

  /** Decides node colors. */
  readonly groupStrategy = signal<ClusterStrategy>(new DepthClusterStrategy(3));
  /** Decides which nodes are kept apart by the cluster force. */
  readonly collapseStrategy = signal<ClusterStrategy>(new DepthClusterStrategy(5));

  groupByDepth(depth: number): void {
    this.groupStrategy.set(new DepthClusterStrategy(depth));
  }

  groupByAttribute(attribute: string): void {
    this.groupStrategy.set(new AttributeClusterStrategy(attribute));
  }

  groupByWard(clusterCount: number): void {
    this.groupStrategy.set(new WardClusterStrategy(this.graphs.nodes(), clusterCount));
  }

  collapseByDepth(depth: number): void {
    this.collapseStrategy.set(new DepthClusterStrategy(depth));
  }

  collapseByWard(clusterCount: number): void {
    this.collapseStrategy.set(new WardClusterStrategy(this.graphs.nodes(), clusterCount));
  }
}
