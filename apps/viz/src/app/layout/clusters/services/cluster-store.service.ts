import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { type ClusterBounds, clusterLabel } from '../operations/cluster-bounds';
import { isFlatLayout } from '../../../views/model/visual-config';
import { ProjectFrames } from '../../../scene/clusters/project-frames';
import { ClusterToggles } from '../../../scene/clusters/cluster-toggles';
import { DrawnSpheres } from '../spheres/drawn-spheres';
import { cardReach } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import { endpointId } from '../../../graph/model/graph.model';
import { ClusterShells } from '../../../scene/clusters/cluster-shells';
import { SubClusterLabels } from '../../../scene/clusters/sub-cluster-labels';
import { type ClusterView } from './cluster-arrow.service';
import { ClusterFocusService } from './cluster-focus.service';
import { ClusterService } from './cluster.service';
import { ancestorIds } from '../../../graph/operations/detail-cut';
import { clusterToken } from '../spheres/nested-clusters';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { VisualService } from '../../../views/services/visual.service';

export interface ClusterEntry {
  key: string;
  /** What the cluster is made of: its folder, its community number. */
  group: string | number;
  label: string;
  size: number;
  color: string;
}

/** What is known of the clusters of the scene: those measured, the nodes of each, and those picked, marked or ticked. */
@Injectable({ providedIn: 'root' })
export class ClusterStoreService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly focus = inject(ClusterFocusService);
  private readonly grouping = inject(ClusterService);
  private readonly visual = inject(VisualService);

  /** Whether the clusters are drawn as titled frames, like the project blocks: those of a Data Vault, titled with their hub or link. */
  framed(): boolean {
    return this.physics.config().layout === 'vault' && this.physics.config().showClusters;
  }

  /** Whether the clusters are drawn as rectangles: the cards of a data model or of a Data Vault in a plane. */
  boxed(): boolean {
    return isFlatLayout(this.physics.config().layout);
  }

  /** A card reaches half its diagonal from its place, a point its radius: the spheres hold the cards whole. */
  readonly extentOf = (node: GraphNode): number => {
    const card = cardReach(node);
    const reach = card === null ? (node.read<number>('radius') ?? 0) : card * this.visual.expectedRadius();
    return reach * (node.read<number>('zoom') ?? 1);
  };

  /** The clusters in the scene, biggest first; refreshed a few times a second. */
  readonly clusters = signal<readonly ClusterEntry[]>([]);

  /** The cluster the camera follows. */
  readonly selected = signal<string | null>(null);

  /** The cluster of any level the interface is about: the one followed, or one marked from a list, a menu or a path. */
  readonly region = signal<string | null>(null);

  /** The clusters whose links with the other checked ones are shown in detail. */
  readonly checked = signal<ReadonlySet<string>>(new Set());

  /** Changes when what decides which links are drawn does: the render service restyles the links then. */
  readonly linkRevision = signal(0);

  shells: ClusterShells | null = null;

  /** The cluster under the pointer. */
  readonly hovered = signal<string | null>(null);

  /** The cluster framed with its neighbours, to tell a second request from the first. */
  withContext: string | null = null;

  /** The frames of the clusters of a Data Vault, titled with their hub or link, and what they were last drawn for. */
  frames: ProjectFrames | null = null;

  framesLook = '';

  /** The +/− buttons over those frames and over the cards a cluster is folded into. */
  toggles: ClusterToggles | null = null;

  subLabels: SubClusterLabels | null = null;

  readonly drawn = new DrawnSpheres();

  bounds: readonly ClusterBounds[] = [];

  colors: ReadonlyMap<unknown, string> = new Map();

  byKey = new Map<string, ClusterBounds>();

  membership = new Map<string, string>();

  /** The sub-project of every node that has one. */
  nodeProject = new Map<string, string>();

  membershipSignature = '';

  private listSignature = '';

  constructor() {
    // the picks belong to the level being looked at: going in or out starts over
    effect(() => {
      this.focus.scope();
      untracked(() => this.checked.set(new Set()));
    });
    effect(() => {
      this.physics.config().showClusters;
      this.checked();
      untracked(() => this.linkRevision.update((revision) => revision + 1));
    });
  }

  /** The element the keys went to and the cluster holding it, which stays in view around it. */
  readonly entered = signal<{ node: string; holder: string } | null>(null);

  /** The nodes of a cluster drawn at the level being looked at; null for another one. */
  membersOf(id: string): ReadonlySet<string> | null {
    const cluster = this.byKey.get(id);
    return cluster ? new Set(cluster.members) : null;
  }

  /** Makes a cluster of any level the one the interface is about, without moving the camera. */
  mark(id: string): void {
    this.graphs.select(null);
    this.dropSelection();
    this.region.set(id);
  }

  dropSelection(): void {
    this.selected.set(null);
    this.region.set(null);
    this.withContext = null;
    this.entered.set(null);
  }

  /** Drops the selection; the camera stays where it is. */
  clear(): void {
    this.dropSelection();
  }

  /** The colour of a cluster of the hierarchy at any level: its own when it is one of the level being looked at, else its nearest ancestor's. */
  colorFor(id: string): string {
    for (const candidate of [id, ...ancestorIds(id)]) {
      const color = this.colors.get(candidate);
      if (color) return color;
    }
    return '#6b7a99';
  }

  /** What the layout calls a cluster, which keeps whether its clusters are in a plane: the group when the clusters are not the hierarchy. */
  flatKey(id: string): string {
    const cluster = this.byKey.get(id);
    return cluster && this.physics.systemsKind() === 'cluster' ? clusterToken(String(cluster.group)) : id;
  }

  toggleChecked(key: string): void {
    this.checked.update((checked) => {
      const next = new Set(checked);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  checkAll(): void {
    this.checked.set(new Set(this.bounds.map((cluster) => cluster.key)));
  }

  uncheckAll(): void {
    this.checked.set(new Set());
  }

  /** The names of the most used elements of a cluster. */
  mainMembers(key: string, limit: number): string[] {
    const members = this.byKey.get(key)?.members ?? [];
    const uses = new Map<string, number>(members.map((id) => [id, 0]));
    for (const link of this.graphs.links()) {
      const target = endpointId(link.target);
      if (link.label === 'relation' && uses.has(target)) uses.set(target, uses.get(target)! + (link.count ?? 1));
    }
    return [...uses]
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => (this.graphs.findNode(id)?.read<string>('name') ?? id).split('::').at(-1)!);
  }

  /** Which cluster each node is in; the links are restyled when it changes. */
  updateMembership(): void {
    const signature = this.bounds.map((cluster) => `${cluster.key}:${cluster.size}`).join('|');
    if (signature === this.membershipSignature) return;
    this.membershipSignature = signature;
    this.membership = new Map(this.bounds.flatMap((cluster) => cluster.members.map((id) => [id, cluster.key] as const)));
    // in the hierarchy a picked cluster may be deeper than the level that is drawn, so it is not among the drawn ones
    if (this.grouping.state().groupBy !== 'hierarchy') {
      this.checked.update((checked) => {
        const alive = new Set([...checked].filter((key) => this.byKey.has(key)));
        return alive.size === checked.size ? checked : alive;
      });
    }
    this.linkRevision.update((revision) => revision + 1);
  }

  /** What the arrows between clusters are worked out from. */
  view(): ClusterView {
    return { membership: this.membership, signature: this.membershipSignature, byKey: this.byKey, nodeProject: this.nodeProject, checked: this.checked(), selected: this.selected() };
  }

  publish(): void {
    const entries = [...this.bounds]
      .sort((a, b) => b.size - a.size)
      .map((cluster): ClusterEntry => ({ key: cluster.key, group: cluster.group, label: clusterLabel(cluster), size: cluster.size, color: this.colors.get(cluster.group) ?? '#cccccc' }));
    const signature = entries.map((entry) => `${entry.key}:${entry.label}:${entry.size}:${entry.color}`).join('|');
    if (signature === this.listSignature) return;
    this.listSignature = signature;
    this.clusters.set(entries);
  }

  /** Forgets the scene and what was measured in it. */
  reset(): void {
    this.toggles = null;
    this.frames = null;
    this.framesLook = '';
    this.subLabels = null;
    this.shells = null;
    this.bounds = [];
    this.byKey = new Map();
    this.membership = new Map();
  }
}
