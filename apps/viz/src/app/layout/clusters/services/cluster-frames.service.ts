import { Injectable, inject } from '@angular/core';
import * as THREE from 'three';
import { type ClusterBounds, clusterTitle } from '../operations/cluster-bounds';
import { CLUSTER_BAND, CLUSTER_LINE } from '../../placement/operations/place-tables';
import { type ClusterToggle, cardToggle } from '../../../scene/clusters/cluster-toggles';
import { ClusterEnd, type LinkEnds } from '../../../scene/clusters/cluster-ends';
import { CARD_LINE_IN_RADII, CARD_PX } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import type { ProjectBlock } from '../operations/project-block';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { VaultFoldService } from '../../../views/services/vault-fold.service';
import { VisualService } from '../../../views/services/visual.service';
import { VAULT_ATTRIBUTE, VAULT_LAYER_ATTRIBUTE } from '../../../graph/model/vault';
import { VAULT_COLORS } from '../../../scene/nodes/attribute-colors';
import { ClusterStoreService } from './cluster-store.service';

/** Height on the screen from which the card of a hub reads as the name of its cluster, in pixels. */
const LEGIBLE_CARD_PX = 70;

/** The clusters drawn as frames in a plane: their borders, fold buttons, and where the links stop or go round. */
@Injectable({ providedIn: 'root' })
export class ClusterFramesService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly visual = inject(VisualService);
  private readonly folds = inject(VaultFoldService);
  private readonly store = inject(ClusterStoreService);

  /** The colour of a vault cluster is that of the hub or link at its head, not the blue of a project block. */
  private frameColor(cluster: ClusterBounds): string | undefined {
    for (const id of cluster.members) {
      const node = this.graphs.findNode(id);
      const kind = node?.read<string>(VAULT_ATTRIBUTE);
      if (kind === 'hub' || kind === 'link' || kind === 'pit' || kind === 'bridge') {
        return node?.read<string>('color') ?? VAULT_COLORS[kind];
      }
    }
    return undefined;
  }

  /** Draws (again, only when something moved or was renamed) the frames of the clusters, or removes them. */
  drawFrames(clusters: readonly ClusterBounds[]): void {
    const frames = this.store.frames;
    if (!frames) return;
    const boxed = this.store.boxed() && this.physics.config().showClusters;
    const ended = boxed ? clusters.filter((cluster) => cluster.half) : [];
    const wanted = this.store.framed() ? ended : [];
    const unit = this.visual.expectedRadius();
    const [band, line] = [CLUSTER_BAND * unit, CLUSTER_LINE * unit];
    const blocks = wanted.map((cluster): ProjectBlock => {
      const half = cluster.half!;
      const title = clusterTitle(cluster);
      return {
        id: cluster.key,
        label: title,
        color: this.frameColor(cluster),
        languages: [],
        layer: 0,
        // the cards, their margin and the band of the title over them: what the bounds of the cluster are
        center: cluster.center,
        width: 2 * half.x,
        height: 2 * half.y,
        caption: { lines: [title], lineHeight: line, band, width: 2 * half.x },
        depth: 0,
        nodeCount: cluster.size,
      };
    });
    const shapeOf = (key: string, center: { x: number; y: number }, width: number, height: number): string => [key, center.x.toFixed(1), center.y.toFixed(1), width.toFixed(1), height.toFixed(1)].join('|');
    const look = this.store.framed()
      ? blocks.map((block) => [block.id, block.label, block.color ?? '', shapeOf(block.id, block.center, block.width, block.height)].join('|')).join(';')
      : ended.map((cluster) => shapeOf(cluster.key, cluster.center, 2 * cluster.half!.x, 2 * cluster.half!.y)).join(';');
    if (look === this.store.framesLook) return;
    this.store.framesLook = look;
    // the links stop at the borders of every drawn cluster, framed or not
    const alive = new Set(ended.map((cluster) => cluster.key));
    for (const key of [...this.clusterEnds.keys()]) if (!alive.has(key)) this.clusterEnds.delete(key);
    for (const cluster of ended) {
      const half = cluster.half!;
      const end = this.clusterEnds.get(cluster.key) ?? new ClusterEnd(cluster.key);
      end.place(cluster.center, 2 * half.x, 2 * half.y);
      this.clusterEnds.set(cluster.key, end);
    }
    this.store.linkRevision.update((revision) => revision + 1);
    if (blocks.length === 0) frames.clear();
    else frames.show(blocks);
  }

  /** What a link to another cluster stops at, in a Data Vault: the frame of that cluster, by the key of the cluster. */
  private readonly clusterEnds = new Map<string, ClusterEnd>();

  /**
   * Where a link is drawn between: in a Data Vault, a link between two clusters stops at the borders of their frames,
   * not at the cards. A link changing layer follows the same rule: the end inside a cluster stops at its frame, even
   * when the other end is a table outside every cluster.
   */
  endsOf(source: GraphNode, target: GraphNode): LinkEnds {
    if (!this.store.boxed() || !this.physics.config().showClusters) return { source, target };
    const [from, to] = [this.store.membership.get(source.id), this.store.membership.get(target.id)];
    const [start, end] = [from === undefined ? undefined : this.clusterEnds.get(from), to === undefined ? undefined : this.clusterEnds.get(to)];
    if (from === to || (!start && !end)) return { source, target };
    if (!this.store.framed()) return start && end ? { source: start.node, target: end.node } : { source, target };
    const crossesLayer = source.read<string>(VAULT_LAYER_ATTRIBUTE) !== target.read<string>(VAULT_LAYER_ATTRIBUTE);
    const anchor = (node: GraphNode): boolean => ['hub', 'link'].includes(node.read<string>(VAULT_ATTRIBUTE) ?? '');
    // any link touching a hub or a link stops at its frame; a cross-layer link stops at every frame it can reach
    if (!crossesLayer && !anchor(source) && !anchor(target) && !(start && end)) return { source, target };
    return { source: start?.node ?? source, target: end?.node ?? target };
  }

  /** The frames, as what the links must go round: a link with an end inside one is not crossing it (see `ClusterEnd`). */
  frameObstacles(): readonly GraphNode[] {
    return [...this.clusterEnds.values()].map((end) => end.node);
  }

  private readonly obstacleEnds = new Map<string, ClusterEnd>();

  /**
   * Every cluster drawn, as an area the links go round: the frames of cards in a flat view, and a square holding a
   * sphere in the other views. A cluster is a card as big as all its cards as far as routing is concerned.
   */
  obstacles(): readonly GraphNode[] {
    const config = this.physics.config();
    // only the clusters that are actually drawn are in the way: a name on its own is not an area
    if (!config.showClusters) return [];
    const framed = this.frameObstacles();
    const framedKeys = new Set(this.clusterEnds.keys());
    const keys = new Set(this.store.bounds.map((cluster) => cluster.key));
    for (const key of [...this.obstacleEnds.keys()]) if (!keys.has(key)) this.obstacleEnds.delete(key);
    const others = this.store.bounds
      .filter((cluster) => !framedKeys.has(cluster.key))
      .map((cluster) => {
        const [width, height] = cluster.half
          ? [2 * cluster.half.x, 2 * cluster.half.y]
          : [2 * cluster.radius, 2 * cluster.radius];
        const end = this.obstacleEnds.get(cluster.key) ?? new ClusterEnd(cluster.key);
        end.place(cluster.center, width, height);
        this.obstacleEnds.set(cluster.key, end);
        return end.node;
      });
    return [...framed, ...others];
  }

  /** The cluster whose +/− button is under the pointer (in normalised device coordinates), if any. */
  toggleAt(pointer: { x: number; y: number }): string | null {
    const toggles = this.store.toggles;
    if (!toggles || !this.graphs.ready()) return null;
    return toggles.pick(pointer, this.graphs.graph.camera());
  }

  /** Puts a `−` on every vault cluster frame and a `+` on every card a cluster is folded into. */
  drawToggles(clusters: readonly ClusterBounds[]): void {
    const toggles = this.store.toggles;
    if (!toggles) return;
    if (this.physics.config().layout !== 'vault') {
      toggles.clear();
      return;
    }
    const unit = this.visual.expectedRadius();
    const size = 2 * unit;
    const entries: ClusterToggle[] = [];
    if (this.store.framed()) for (const cluster of clusters) {
      const key = cluster.key.split('\u0000')[0];
      if (!cluster.half || this.folds.isFolded(key)) continue;
      const { center, half } = cluster;
      entries.push({
        cluster: key,
        sign: '−',
        center: { x: center.x + half.x - size, y: center.y + half.y - CLUSTER_BAND * unit / 2, z: center.z },
        size,
      });
    }
    for (const node of this.graphs.nodes()) {
      const cluster = node.read<string>('foldedCluster');
      if (cluster === null) continue;
      const extent = node.meshes?.cardExtent?.() ?? this.cardExtentOf(node, unit);
      // a folded card is drawn like any table card: put the button inside its title band, on the right
      const headerPx = CARD_PX.titleLine + 4 + (node.read<string>('stereotype') === null ? 0 : CARD_PX.stereotype);
      const header = (headerPx * CARD_LINE_IN_RADII) / CARD_PX.line * unit;
      entries.push(cardToggle(cluster, node, extent, header, unit));
    }
    toggles.update(entries);
  }

  /** Size of a card from its attributes, before its mesh is there. */
  private cardExtentOf(node: GraphNode, unit: number): { width: number; height: number } {
    const width = node.read<number>('cardWidth');
    const height = node.read<number>('cardHeight');
    return { width: (width ?? 8) * unit, height: (height ?? 5) * unit };
  }

  /**
   * A cluster of a Data Vault is named after its hub (or link): once the card of that hub stands big enough on the
   * screen for its title to be read, the name over the cluster would only say it again.
   */
  namedByItsCard(camera: THREE.PerspectiveCamera, height: number): ((cluster: ClusterBounds) => boolean) | undefined {
    if (this.physics.config().layout !== 'vault' || height <= 0) return undefined;
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const at = new THREE.Vector3();
    return (cluster) => {
      const anchor = cluster.members.map((id) => this.graphs.findNode(id)).find((node) => {
        const kind = node?.read<string>(VAULT_ATTRIBUTE);
        return kind === 'hub' || kind === 'link';
      });
      const extent = anchor?.meshes?.cardExtent?.();
      if (!anchor || !extent) return false;
      const distance = Math.max(1e-6, camera.position.distanceTo(at.set(anchor.x, anchor.y, anchor.z)));
      return (extent.height / (distance * viewHeight)) * height >= LEGIBLE_CARD_PX;
    };
  }
}
