import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import * as THREE from 'three';

import { type ClusterBounds, clusterBounds, clusterLabel, smallestHit } from '../core/cluster/cluster-bounds';
import { type ClusterLink, clusterLinks, showsDetail } from '../core/cluster/cluster-links';
import { groupColors } from '../core/cluster/group-colors';
import { endpointId, type GraphLink } from '../core/graph/graph.model';
import { ClusterLinkMeshes } from '../core/render/cluster-link-meshes';
import { ClusterShells } from '../core/render/cluster-shells';
import { CameraService } from './camera.service';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';

/** Seen from this many radii away, a selected cluster fills the view. */
const APPROACH_RADII = 3;
const LIST_REFRESH_MS = 250;
/** Most links drawn between clusters: the strongest. */
const MAX_CLUSTER_LINKS = 150;

export interface ClusterEntry {
  key: string;
  label: string;
  size: number;
}

/**
 * The clusters as things of the scene: drawn as spheres around their nodes (when asked), named, linked by one link
 * for each pair, and picked with the pointer or from a list. The camera then follows the selected cluster, so that
 * rotating goes around it. The clusters that are checked show the precise links between their nodes; those of the
 * others are left out, the link between two clusters standing for them.
 */
@Injectable({ providedIn: 'root' })
export class ClusterShellService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);

  /** The clusters in the scene, biggest first; refreshed a few times a second. */
  readonly clusters = signal<readonly ClusterEntry[]>([]);
  /** The cluster the camera follows. */
  readonly selected = signal<string | null>(null);
  /** The clusters whose links with the other checked ones are shown in detail. */
  readonly checked = signal<ReadonlySet<string>>(new Set());
  /** Changes when what decides which links are drawn does: the render service restyles the links then. */
  readonly linkRevision = signal(0);

  private shells: ClusterShells | null = null;
  private linkMeshes: ClusterLinkMeshes | null = null;
  private bounds: readonly ClusterBounds[] = [];
  private byKey = new Map<string, ClusterBounds>();
  private membership = new Map<string, string>();
  private membershipSignature = '';
  private pairs: readonly ClusterLink[] = [];
  private pairsFor: { signature: string; links: unknown; checked: ReadonlySet<string> } | null = null;
  private listSignature = '';

  constructor() {
    effect(() => {
      this.physics.config().showClusters;
      this.checked();
      untracked(() => this.linkRevision.update((revision) => revision + 1));
    });
  }

  /** Adds the shells to the scene and starts following them; returns a function undoing it. */
  start(): () => void {
    const shells = new ClusterShells();
    const linkMeshes = new ClusterLinkMeshes();
    this.shells = shells;
    this.linkMeshes = linkMeshes;
    const graph = this.graphs.graph;
    graph.scene().add(shells.group, linkMeshes.group);

    let frame = requestAnimationFrame(function loop() {
      tick();
      frame = requestAnimationFrame(loop);
    });
    const tick = () => this.tick(shells, linkMeshes);
    const listTimer = setInterval(() => this.publish(), LIST_REFRESH_MS);

    return () => {
      cancelAnimationFrame(frame);
      clearInterval(listTimer);
      graph.scene().remove(shells.group, linkMeshes.group);
      shells.dispose();
      linkMeshes.dispose();
      this.shells = null;
      this.linkMeshes = null;
      this.bounds = [];
      this.byKey = new Map();
      this.membership = new Map();
      this.selected.set(null);
    };
  }

  select(key: string): void {
    const cluster = this.byKey.get(key);
    if (!cluster) return;
    this.selected.set(key);
    this.camera.approach(cluster.center, cluster.radius * APPROACH_RADII);
  }

  /** Drops the selection; the camera stays where it is. */
  clear(): void {
    this.selected.set(null);
  }

  /** Back to the whole graph. */
  showAll(): void {
    this.selected.set(null);
    this.camera.zoomToFit();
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

  /**
   * True for a link between nodes of two different clusters that are not both checked: the link between the
   * clusters stands for it.
   */
  hidesLink(link: GraphLink): boolean {
    if (!this.physics.config().showClusters || link.label !== 'relation') return false;
    const from = this.membership.get(endpointId(link.source));
    const to = this.membership.get(endpointId(link.target));
    if (from === undefined || to === undefined || from === to) return false;
    return !showsDetail(this.checked(), from, to);
  }

  /** Acts on the cluster under a click at `pointer` (in normalised device coordinates): follows it, or checks it; true when there is one. */
  pick(pointer: { x: number; y: number }, toggle = false): boolean {
    const shells = this.shells;
    if (!shells) return false;
    const camera = this.graphs.graph.camera();
    const origin = new THREE.Vector3();
    camera.getWorldPosition(origin);
    const direction = new THREE.Vector3(pointer.x, pointer.y, 0.5).unproject(camera).sub(origin).normalize();

    const hit = new Set(shells.hits(origin, direction));
    const cluster = smallestHit(this.bounds.filter((candidate) => hit.has(candidate.key)));
    if (cluster) {
      if (toggle) this.toggleChecked(cluster.key);
      else this.select(cluster.key);
    }
    return cluster !== null;
  }

  private tick(shells: ClusterShells, linkMeshes: ClusterLinkMeshes): void {
    const { showClusters, showClusterNames, clusterMinSize } = this.physics.config();
    if (!this.graphs.ready() || !(showClusters || showClusterNames)) {
      if (this.bounds.length > 0) {
        this.bounds = [];
        this.byKey = new Map();
        this.updateMembership();
        shells.clear();
        linkMeshes.clear();
      }
      return;
    }

    const nodes = this.graphs.nodes();
    this.bounds = clusterBounds(nodes, { minSize: clusterMinSize, spheresOf: (node) => this.physics.systemOf(node) });
    this.byKey = new Map(this.bounds.map((cluster) => [cluster.key, cluster]));
    this.updateMembership();

    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const screen = this.graphs.graph.renderer().domElement;
    shells.update(this.bounds, groupColors(nodes.map((node) => node.read('group'))), this.selected(), this.checked(), {
      spheres: showClusters,
      names: showClusterNames,
      view: { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight) },
    });
    if (showClusters) linkMeshes.update(this.linksBetweenClusters(), this.byKey, this.checked());
    else linkMeshes.clear();

    const selected = this.byKey.get(this.selected() ?? '');
    if (selected) this.camera.follow(selected.center);
    else if (this.selected() !== null) this.selected.set(null);
  }

  /** Which cluster each node is in; the links are restyled when it changes. */
  private updateMembership(): void {
    const signature = this.bounds.map((cluster) => `${cluster.key}:${cluster.size}`).join('|');
    if (signature === this.membershipSignature) return;
    this.membershipSignature = signature;
    this.membership = new Map(this.bounds.flatMap((cluster) => cluster.members.map((id) => [id, cluster.key] as const)));
    this.checked.update((checked) => {
      const alive = new Set([...checked].filter((key) => this.byKey.has(key)));
      return alive.size === checked.size ? checked : alive;
    });
    this.linkRevision.update((revision) => revision + 1);
  }

  /** The links between clusters, summed per pair; worked out again only when the clusters or the links change. */
  private linksBetweenClusters(): readonly ClusterLink[] {
    const links = this.graphs.links();
    const checked = this.checked();
    const known = this.pairsFor;
    if (known && known.signature === this.membershipSignature && known.links === links && known.checked === checked) return this.pairs;

    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    this.pairs = clusterLinks(usage, this.membership, MAX_CLUSTER_LINKS, (a, b) => showsDetail(checked, a, b));
    this.pairsFor = { signature: this.membershipSignature, links, checked };
    return this.pairs;
  }

  private publish(): void {
    const entries = [...this.bounds]
      .sort((a, b) => b.size - a.size)
      .map((cluster): ClusterEntry => ({ key: cluster.key, label: clusterLabel(cluster), size: cluster.size }));
    const signature = entries.map((entry) => `${entry.key}:${entry.size}`).join('|');
    if (signature === this.listSignature) return;
    this.listSignature = signature;
    this.clusters.set(entries);
  }
}
