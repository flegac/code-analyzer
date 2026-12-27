import { Injectable, inject, signal } from '@angular/core';
import { type ClusterBounds, clusterBounds, fitInRooms, footprintOf, isAnonymous } from '../operations/cluster-bounds';
import { snapToLayout } from '../operations/layout-bubbles';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN } from '../../placement/operations/place-tables';
import { ClusterNamer } from '../operations/cluster-namer';
import { NAME_SEPARATOR } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import { groupFlowColors } from '../operations/group-colors';
import { endpointId } from '../../../graph/model/graph.model';
import { ClusterFisheyeService } from './cluster-fisheye.service';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { VisualService } from '../../../views/services/visual.service';
import { VAULT_ATTRIBUTE } from '../../../graph/model/vault';
import { ClusterStoreService } from './cluster-store.service';

/** Cluster bounds and colours are measured at this pace: the camera and labels still follow every frame. */
const BOUNDS_EVERY_MS = 66;

/** A sum of where the nodes stand, each weighing differently: it changes when any of them moves. */
function positionsSum(nodes: readonly { x?: number; y?: number; z?: number }[]): number {
  let sum = 0;
  nodes.forEach((node, index) => {
    const weight = 1 + (index % 97) * 0.013;
    sum += weight * ((node.x ?? 0) * 1.31 + (node.y ?? 0) * 1.73 + (node.z ?? 0) * 2.17);
  });
  return sum;
}

/** Measures the clusters of the scene from where their nodes stand: their bounds, names and colours. */
@Injectable({ providedIn: 'root' })
export class ClusterMeasureService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly visual = inject(VisualService);
  private readonly fisheye = inject(ClusterFisheyeService);
  private readonly store = inject(ClusterStoreService);

  /** A hub or a link with no satellite is one table card, not a cluster: it has no frame and no fold button. */
  private hasSatellite(cluster: ClusterBounds): boolean {
    return cluster.members.some((id) => this.graphs.findNode(id)?.read<string>(VAULT_ATTRIBUTE) === 'satellite');
  }

  /** A cluster is the whole system of spheres it is drawn on, with one name at its middle, unless the systems are sub-projects. */
  private cutBySpheres(): boolean {
    const kind = this.physics.systemsKind();
    return kind !== 'hierarchy' && kind !== 'cluster';
  }

  measuredAt = 0;

  /** What the clusters were last measured from (see `tick`): measured again when any of it changes. */
  private measuredFrom: readonly unknown[] = [];

  private readonly namer = new ClusterNamer();

  /** The names of the clusters made of the words that dominate them: by group, for the groups that are only numbers. */
  readonly clusterNames = signal<ReadonlyMap<string, string>>(new Map());

  /** Gives the clusters that are only a number a name made of what is inside; worked out again only when they change. */
  private withNames(bounds: ClusterBounds[], nodes: readonly GraphNode[]): ClusterBounds[] {
    const groups = new Map<string, string[]>();
    for (const node of nodes) {
      const group = node.read<string | number>('group');
      if (group === null || !isAnonymous(group)) continue;
      // a card is named as what it gathers would be
      const gathered = [node.read<string>('dataIds'), node.read<string>('operationIds')].flatMap((list) => list?.split(NAME_SEPARATOR) ?? []);
      const ids = gathered.length > 0 ? gathered : [node.id];
      const list = groups.get(String(group));
      if (list) list.push(...ids);
      else groups.set(String(group), ids);
    }
    const names = this.namer.of(groups);
    if (this.clusterNames() !== names) this.clusterNames.set(names);
    if (names.size === 0) return bounds;
    return bounds.map((cluster) => (isAnonymous(cluster.group) ? { ...cluster, name: names.get(String(cluster.group)) } : cluster));
  }

  /** Measures the clusters and their colours again, when something they are measured from has changed. */
  remeasure(nodes: readonly GraphNode[], now: number): void {
    const { clusterMinSize } = this.physics.config();
    // measured again only when something they are measured from has changed: the places of the nodes, the settings,
    // the links, the systems and blocks of the placement. A turn of the view changes none of them
    const inputs = [positionsSum(nodes), nodes.length, this.physics.config(), this.visual.config(), this.graphs.links(), this.physics.solarClusters(), this.physics.blocks(), this.graphs.revealing()];
    const changed = inputs.length !== this.measuredFrom.length || inputs.some((value, index) => value !== this.measuredFrom[index]);
    if ((changed && now - this.measuredAt >= BOUNDS_EVERY_MS) || this.store.bounds.length === 0) {
      this.measuredAt = now;
      this.measuredFrom = inputs;
      const measured = this.withNames(
        fitInRooms(
          snapToLayout(
            clusterBounds(nodes, {
              // every hub and link is a cluster of its own in the vault, even with no satellite around it
              minSize: this.store.framed() ? 1 : clusterMinSize,
              spheresOf: this.cutBySpheres() ? (node) => this.physics.systemOf(node) : undefined,
              extentOf: this.store.extentOf,
              // the clusters of cards in a plane (data model, Data Vault) are rectangles round their cards
              ...(this.store.boxed() ? { boxOf: (node: GraphNode) => footprintOf(node, this.visual.expectedRadius()), boxMargin: CLUSTER_BOX_MARGIN * this.visual.expectedRadius(), boxAbove: this.store.framed() ? CLUSTER_BAND * this.visual.expectedRadius() : 0 } : {}),
            }),
            // moved spheres are apart already: they must not be put back in the room of the layout
            this.store.drawn.of(this.physics.solarClusters(), nodes, (node) => this.physics.systemOf(node), this.store.extentOf, now, !this.fisheye.active, this.fisheye.pinned),
            (id) => this.store.drawn.clusterOf(id),
          ),
          this.physics.blocks(),
        ),
        nodes,
      );
      this.store.bounds = this.store.framed() ? measured.filter((cluster) => this.hasSatellite(cluster)) : measured;
      this.store.byKey = new Map(this.store.bounds.map((cluster) => [cluster.key, cluster]));
      this.store.nodeProject = new Map(nodes.flatMap((node) => {
        const project = node.read<string>('project');
        return project === null ? [] : [[node.id, project] as const];
      }));
      this.store.updateMembership();
      // the same colours as the nodes: the flow of the uses between the clusters, the central and the external apart
      const all = this.graphs.nodes();
      this.store.colors = groupFlowColors(
        all.map((node) => ({ id: node.id, group: node.read('group') })),
        this.graphs
          .links()
          .filter((link) => link.label === 'relation')
          .map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 })),
      );
    }
  }
}
