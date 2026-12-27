import { Injectable, computed, inject } from '@angular/core';

import { holdEachOtherBy } from '../../layout/clusters/operations/enclosure';
import { type Direction, directionWeight, directionWidth, linkDirections } from '../../layout/clusters/operations/link-direction';
import { endpointId, linkKey } from '../../graph/model/graph.model';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';

/**
 * The way each use goes among the uses between the clusters it joins, at every level of the hierarchy: what the colours
 * of the problems show of the direction of the relation the graph is organised by.
 */
@Injectable({ providedIn: 'root' })
export class LinkDirectionService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);

  private readonly directions = computed<ReadonlyMap<string, Direction>>(() => {
    const solar = this.physics.solarClusters();
    if (solar.length === 0) return new Map();
    const parentOf = new Map(solar.map((cluster) => [cluster.id, cluster.parent] as const));
    const clusterOf = new Map<string, string>();
    for (const node of this.graphs.nodes()) {
      const id = this.physics.systemOf(node)?.id;
      if (id != null && parentOf.has(id)) clusterOf.set(node.id, id);
    }
    const usage = this.graphs
      .links()
      .filter((link) => link.label === 'relation')
      .map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const names = new Map(solar.flatMap((cluster) => (cluster.key === undefined ? [] : [[cluster.id, cluster.key] as const])));
    return linkDirections(usage, clusterOf, parentOf, linkKey, holdEachOtherBy(names));
  });

  /** Changes when the directions do. */
  readonly revision = computed(() => this.directions());

  /** The weight of a link for the colours of the problems, 0 (the major way) to 1 (the minor way); null for a link inside a cluster. */
  weight(source: string, target: string): number | null {
    const direction = this.directions().get(linkKey(source, target));
    return direction ? directionWeight(direction) : null;
  }

  /** How many times wider a link is drawn for the way it goes; null for a link inside a cluster. */
  widthFactor(source: string, target: string): number | null {
    const direction = this.directions().get(linkKey(source, target));
    return direction ? directionWidth(direction) : null;
  }
}
