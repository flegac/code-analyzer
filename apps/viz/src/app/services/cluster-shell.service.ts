import { Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';
import * as THREE from 'three';

import { type ClusterBounds, clusterBounds, clusterLabel, fitInRooms, isAnonymous } from '../core/cluster/cluster-bounds';
import { ClusterNamer } from '../core/cluster/cluster-namer';
import { SUBSTANTIAL, type ClusterLink, clusterLinks, showsDetail, substantialLinks } from '../core/cluster/cluster-links';
import { NAME_SEPARATOR } from '../core/graph/data-class';
import type { GraphNode } from '../core/graph/graph-node';
import { groupColors } from '../core/cluster/group-colors';
import { endpointId, type GraphLink } from '../core/graph/graph.model';
import type { ProjectBlock } from '../core/cluster/project-block';
import { holdEachOther, holdEachOtherBy } from '../core/cluster/enclosure';
import { type ScopedLink, nestedClusterLinks } from '../core/cluster/nested-links';
import { type Ball, ClusterLinkMeshes } from '../core/render/cluster-link-meshes';
import type { SolarCluster } from '../core/projects/solar-system';
import { ClusterShells } from '../core/render/cluster-shells';
import { SubClusterLabels, type SubLabel } from '../core/render/sub-cluster-labels';
import { shortName } from '../core/cluster/cluster-bounds';
import { CameraService } from './camera.service';
import { ClusterFocusService } from './cluster-focus.service';
import { ClusterService } from './cluster.service';
import { ancestorIds } from '../core/graph/detail-cut';
import { clusterToken } from '../core/projects/nested-clusters';
import { GraphService } from './graph.service';
import { PhysicsService } from './physics.service';
import { IsolationService } from './isolation.service';
import { ProblemService } from './problem.service';
import { VisualService } from './visual.service';

/** Room left around a cluster that is brought into view. */
/** The links between two clusters one of which is a folder of the other keep the plain colour: neither way is the wrong one. */
function plainWhenHolding<T extends ClusterLink>(links: readonly T[], holding: (a: string, b: string) => boolean): T[] {
  return links.map((link) => (holding(link.from, link.to) ? { ...link, plain: true } : link));
}

const FIT_PADDING = 1.15;
const LIST_REFRESH_MS = 250;
const DOUBLE_CLICK_MS = 400;
/** Without project blocks, the text of a name is this share of the side of the biggest cluster (the share a project title has of its block). */
const NAME_REFERENCE_SHARE = 0.07;
/** The arrows between the sub-clusters of a cluster appear once that cluster is this big on the screen (its radius, in pixels). */
const NESTED_MIN_PX = 150;
/** More arrows than this inside the clusters would only saturate the picture: the strongest are kept. */
const MAX_NESTED_ARROWS = 160;
/** How far, in normalised device coordinates, the second click of a double click may be from the first. */
const DOUBLE_CLICK_REACH = 0.015;

export interface ClusterEntry {
  key: string;
  /** What the cluster is made of: its folder, its community number. */
  group: string | number;
  label: string;
  size: number;
  color: string;
}

/**
 * The clusters as things of the scene: drawn as spheres around their nodes (when asked), named, linked by one link
 * for each pair, and picked with the pointer or from a list. The camera then follows the selected cluster, so that
 * rotating goes around it. The clusters that are checked show the precise links between their nodes; those of the
 * others are left out, the link between two clusters standing for them.
 */
/** Cluster bounds and colours are measured at this pace: the camera and labels still follow every frame. */
const BOUNDS_EVERY_MS = 66;

@Injectable({ providedIn: 'root' })
export class ClusterShellService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
  private readonly focus = inject(ClusterFocusService);
  private readonly grouping = inject(ClusterService);
  private readonly visual = inject(VisualService);
  private readonly injector = inject(Injector);
  private readonly problems = inject(ProblemService);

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

  private shells: ClusterShells | null = null;
  private linkMeshes: ClusterLinkMeshes | null = null;
  private nestedFor: { solar: unknown; links: unknown; nodes: unknown; share: number; links2: readonly ScopedLink[]; balls: ReadonlyMap<string, Ball> } | null = null;
  private subLabels: SubClusterLabels | null = null;
  private subs: { solar: unknown; frontier: unknown; list: readonly SubLabel[] } = { solar: null, frontier: null, list: [] };
  private bounds: readonly ClusterBounds[] = [];
  private colors: ReadonlyMap<unknown, string> = new Map();
  private lastName: { id: string; at: number; x: number; y: number } | null = null;
  private byKey = new Map<string, ClusterBounds>();
  private membership = new Map<string, string>();
  /** The sub-project of every node that has one. */
  private nodeProject = new Map<string, string>();
  private projectPairs: { links: readonly GraphLink[]; nodes: ReadonlyMap<string, string>; share: number; pairs: readonly ClusterLink[] } | null = null;
  private ballsFor: { blocks: readonly ProjectBlock[]; balls: ReadonlyMap<string, Ball> } | null = null;
  private membershipSignature = '';
  private pairs: readonly ClusterLink[] = [];
  private pairsFor: { signature: string; links: unknown; checked: ReadonlySet<string>; selected: string | null; share: number } | null = null;
  /** The fewest and the most uses of the arrows between clusters now drawn: what their thickness goes from and to. */
  readonly arrowRange = signal<{ min: number; max: number } | null>(null);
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

  /** Adds the shells to the scene and starts following them; returns a function undoing it. */
  start(): () => void {
    const shells = new ClusterShells();
    const linkMeshes = new ClusterLinkMeshes();
    const nestedMeshes = new ClusterLinkMeshes(true);
    const projectMeshes = new ClusterLinkMeshes();
    const subLabels = new SubClusterLabels();
    this.subLabels = subLabels;
    this.shells = shells;
    this.linkMeshes = linkMeshes;
    const graph = this.graphs.graph;
    graph.scene().add(shells.group, linkMeshes.group, nestedMeshes.group, projectMeshes.group, subLabels.group);

    let frame = requestAnimationFrame(function loop() {
      tick();
      frame = requestAnimationFrame(loop);
    });
    const tick = () => this.tick(shells, linkMeshes, nestedMeshes, projectMeshes);
    const listTimer = setInterval(() => this.publish(), LIST_REFRESH_MS);

    return () => {
      cancelAnimationFrame(frame);
      clearInterval(listTimer);
      graph.scene().remove(shells.group, linkMeshes.group, nestedMeshes.group, projectMeshes.group, subLabels.group);
      shells.dispose();
      projectMeshes.dispose();
      linkMeshes.dispose();
      nestedMeshes.dispose();
      subLabels.dispose();
      this.subLabels = null;
      this.shells = null;
      this.linkMeshes = null;
      this.bounds = [];
      this.byKey = new Map();
      this.membership = new Map();
      this.dropSelection();
    };
  }

  select(key: string): void {
    const cluster = this.byKey.get(key);
    if (!cluster) return;
    this.graphs.select(null);
    this.selected.set(key);
    this.region.set(key);
    this.camera.fitSphere(cluster.center, cluster.radius * FIT_PADDING);
  }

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

  private dropSelection(): void {
    this.selected.set(null);
    this.region.set(null);
  }

  /** Drops the selection; the camera stays where it is. */
  clear(): void {
    this.dropSelection();
  }

  /** Back to the whole graph. */
  showAll(): void {
    this.dropSelection();
    this.fitScene();
  }

  /** Resets the view: the drawing plane faces the screen and the whole scene is in view (the sphere holding every cluster when there are some, else the nodes). */
  fitScene(durationMs = 25): void {
    this.camera.faceScreen();
    const blocks = this.physics.blocks();
    const root = this.physics.solarClusters().find((cluster) => cluster.parent === null);
    if (blocks.length > 0) {
      // the sub-projects are blocks side by side: the view takes them all
      const left = Math.min(...blocks.map((block) => block.center.x - block.width / 2));
      const right = Math.max(...blocks.map((block) => block.center.x + block.width / 2));
      const bottom = Math.min(...blocks.map((block) => block.center.y - block.height / 2));
      const top = Math.max(...blocks.map((block) => block.center.y + block.height / 2));
      this.camera.fitBox({ x: (left + right) / 2, y: (bottom + top) / 2, z: 0 }, right - left, top - bottom);
    } else if (root) this.camera.fitSphere(root.center, root.radius);
    else this.camera.zoomToFit(durationMs);
  }

  /** The checked clusters in view, or the whole scene when none is checked. */
  fit(): void {
    if (this.checked().size > 0) this.fitChecked();
    else this.showAll();
  }

  /** Moves to the next cluster of the list (the previous one for -1), wrapping round. */
  step(direction: 1 | -1): void {
    const entries = this.clusters();
    if (entries.length === 0) return;
    const current = entries.findIndex((entry) => entry.key === this.selected());
    const next = current < 0 ? (direction > 0 ? 0 : entries.length - 1) : (current + direction + entries.length) % entries.length;
    this.select(entries[next].key);
  }

  /** Moves the camera to the checked clusters together. */
  fitChecked(): void {
    const checked = this.bounds.filter((cluster) => this.checked().has(cluster.key));
    if (checked.length === 0) return;
    const center = {
      x: checked.reduce((sum, cluster) => sum + cluster.center.x, 0) / checked.length,
      y: checked.reduce((sum, cluster) => sum + cluster.center.y, 0) / checked.length,
      z: checked.reduce((sum, cluster) => sum + cluster.center.z, 0) / checked.length,
    };
    const radius = Math.max(...checked.map((cluster) => Math.hypot(cluster.center.x - center.x, cluster.center.y - center.y, cluster.center.z - center.z) + cluster.radius));
    this.dropSelection();
    this.camera.fitSphere(center, radius * FIT_PADDING);
  }

  /**
   * Narrows the view to the checked clusters (the one followed when none is checked) and shows the clusters inside
   * them. Only clusters made of the hierarchy can be opened.
   */
  openChecked(): void {
    // made of the hierarchy, the key of a cluster at any level is its id in it
    const ids = this.checked().size > 0 ? [...this.checked()] : this.selected() ? [this.selected()!] : [];
    this.openIds(ids);
  }

  /** Narrows the view to these clusters of the hierarchy, whatever their level. */
  openIds(ids: readonly string[]): void {
    if (this.grouping.state().groupBy !== 'hierarchy' || ids.length === 0) return;
    this.checked.set(new Set());
    this.dropSelection();
    this.focus.open(ids);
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

  /** The sphere holding the displayed nodes inside a cluster of the hierarchy, whatever its level. */
  regionOf(id: string): { center: { x: number; y: number; z: number }; radius: number } | null {
    const inside = this.graphs.nodes().filter((node) => (node.id === id || ancestorIds(node.id).includes(id)) && Number.isFinite(node.x + node.y + node.z));
    if (inside.length === 0) return null;
    const center = {
      x: inside.reduce((sum, node) => sum + node.x, 0) / inside.length,
      y: inside.reduce((sum, node) => sum + node.y, 0) / inside.length,
      z: inside.reduce((sum, node) => sum + node.z, 0) / inside.length,
    };
    const radius = Math.max(...inside.map((node) => Math.hypot(node.x - center.x, node.y - center.y, node.z - center.z) + (node.read<number>('radius') ?? 0)));
    return { center, radius: Math.max(radius, 1) };
  }

  /** Brings a cluster of any level into view. */
  /** The camera turns around the middle of cluster `id`. */
  pivotOnCluster(id: string): void {
    const center = this.byKey.get(id)?.center ?? this.physics.solarClusters().find((cluster) => cluster.id === id)?.center;
    if (center) this.camera.pivotOn(center);
  }

  fitCluster(id: string): void {
    const cluster = this.byKey.get(id);
    if (cluster) {
      this.select(id);
      return;
    }
    // a sub-cluster is a sphere of its own, whatever it is made of
    const region = this.physics.solarClusters().find((solar) => solar.id === id) ?? this.regionOf(id);
    if (!region) return;
    this.mark(id);
    this.camera.fitSphere(region.center, region.radius * FIT_PADDING);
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
    if (!this.physics.config().showClusters || link.label !== 'relation' || this.visual.config().links.interCluster) return false;
    const from = this.membership.get(endpointId(link.source));
    const to = this.membership.get(endpointId(link.target));
    if (from === undefined || to === undefined || from === to) return false;
    return !showsDetail(this.checked(), from, to);
  }

  /**
   * Acts on the name under a click (`pointer` in normalised device coordinates): its tick checks the cluster, the rest
   * of it follows the cluster. True when there is a name there, whatever is behind it.
   */
  pickName(pointer: { x: number; y: number }): boolean {
    const shells = this.shells;
    if (!shells || !this.graphs.ready()) return false;

    // the first click of a double click moved the camera: the second one is judged by where it lands, not by what is there now
    const previous = this.lastName;
    this.lastName = null;
    if (previous && performance.now() - previous.at < DOUBLE_CLICK_MS && Math.hypot(pointer.x - previous.x, pointer.y - previous.y) < DOUBLE_CLICK_REACH) {
      this.openIds([previous.id]);
      return true;
    }

    const camera = this.graphs.graph.camera();
    const hit = shells.nameAt(pointer, camera);
    const sub = hit ? null : this.subLabels?.nameAt(pointer, camera);
    const found = hit ? { id: hit.key, onTick: hit.onTick } : sub;
    if (!found) return false;
    // only the clusters that are drawn as such can be ticked; a sub-cluster is brought into view
    if (found.onTick && (this.byKey.has(found.id) || this.grouping.state().groupBy === 'hierarchy')) {
      this.toggleChecked(found.id);
      return true;
    }
    this.lastName = { id: found.id, at: performance.now(), x: pointer.x, y: pointer.y };
    this.fitCluster(found.id);
    return true;
  }

  /** Acts on the cluster under a click at `pointer` (in normalised device coordinates): follows it, or checks it; true when there is one. */
  pick(pointer: { x: number; y: number }, toggle = false): boolean {
    const key = this.clusterAt(pointer);
    if (key === null) return false;
    if (toggle) this.toggleChecked(key);
    else this.select(key);
    return true;
  }

  /** The cluster drawn in front at `pointer` (in normalised device coordinates), if any. */
  clusterAt(pointer: { x: number; y: number }): string | null {
    const shells = this.shells;
    if (!shells) return null;
    const camera = this.graphs.graph.camera();
    const origin = new THREE.Vector3();
    camera.getWorldPosition(origin);
    const direction = new THREE.Vector3(pointer.x, pointer.y, 0.5).unproject(camera).sub(origin).normalize();

    // the sphere met first is the one that is seen in front
    const [nearest] = shells.hits(origin, direction);
    return nearest !== undefined && this.byKey.has(nearest) ? nearest : null;
  }

  /** A cluster is the whole system of spheres it is drawn on, with one name at its middle, unless the systems are sub-projects. */
  private cutBySpheres(): boolean {
    const kind = this.physics.systemsKind();
    return kind !== 'hierarchy' && kind !== 'cluster';
  }

  private measuredAt = 0;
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

  private tick(shells: ClusterShells, linkMeshes: ClusterLinkMeshes, nestedMeshes: ClusterLinkMeshes, projectMeshes: ClusterLinkMeshes): void {
    const { showClusters, showClusterNames, clusterMinSize } = this.physics.config();
    if (!this.graphs.ready() || !(showClusters || showClusterNames)) {
      if (this.bounds.length > 0) {
        this.bounds = [];
        this.byKey = new Map();
        this.updateMembership();
        shells.clear();
        linkMeshes.clear();
        nestedMeshes.clear();
        projectMeshes.clear();
        this.subLabels?.clear();
      }
      return;
    }

    const nodes = this.graphs.revealing() ? this.graphs.nodes().filter((node) => Number.isFinite(node.x + node.y + node.z)) : this.graphs.nodes();
    const now = performance.now();
    if (now - this.measuredAt >= BOUNDS_EVERY_MS || this.bounds.length === 0) {
      this.measuredAt = now;
      this.bounds = this.withNames(
        fitInRooms(
          clusterBounds(nodes, {
            minSize: clusterMinSize,
            spheresOf: this.cutBySpheres() ? (node) => this.physics.systemOf(node) : undefined,
          }),
          this.physics.blocks(),
        ),
        nodes,
      );
      this.byKey = new Map(this.bounds.map((cluster) => [cluster.key, cluster]));
      this.nodeProject = new Map(nodes.flatMap((node) => {
        const project = node.read<string>('project');
        return project === null ? [] : [[node.id, project] as const];
      }));
      this.updateMembership();
      this.colors = groupColors(nodes.map((node) => node.read('group')));
    }

    const isolation = this.injector.get(IsolationService);
    const drawn = isolation.active ? this.bounds.filter((cluster) => isolation.showsAny(cluster.members)) : this.bounds;
    const drawnByKey = isolation.active ? new Map(drawn.map((cluster) => [cluster.key, cluster] as const)) : this.byKey;
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const screen = this.graphs.graph.renderer().domElement;
    const focused = this.selected() !== null || this.focus.scope().length > 0;
    const boundaries = showClusters && this.physics.config().constraints.showSpheres;
    const reference = this.nameReference();
    shells.update(drawn, this.colors, this.selected(), this.checked(), {
      spheres: boundaries,
      names: showClusterNames,
      view: { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight) },
      focused,
      reference,
    });
    const subs = this.subLabelsOf().filter((sub) => isolation.keepsCluster(sub.id));
    shells.showSubBubbles(boundaries ? subs : []);
    if (showClusterNames) this.subLabels?.update(subs, { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight), focused, reference }, this.checked());
    else this.subLabels?.clear();
    if (showClusters && this.visual.config().links.betweenClusters) linkMeshes.update(
        plainWhenHolding(this.linksBetweenClusters(), holdEachOther).filter((pair) => !isolation.active || ((drawnByKey.get(pair.from)?.members.some((id) => isolation.touches([id])) ?? false) || (drawnByKey.get(pair.to)?.members.some((id) => isolation.touches([id])) ?? false))),
        drawnByKey,
        this.checked(), this.visual.config().links.particles, this.problems.enabled());
    else linkMeshes.clear();
    if (showClusters && this.visual.config().links.betweenClusters) {
      const { links, balls } = this.nestedArrows();
      nestedMeshes.update(plainWhenHolding(this.visibleNested(links, balls, camera, screen.clientHeight), this.nestedHold()).filter((link) => isolation.keepsCluster(link.from) && isolation.keepsCluster(link.to)), balls, new Set(), this.visual.config().links.particles, this.problems.enabled());
    } else nestedMeshes.clear();

    const blocks = this.physics.blocks();
    if (showClusters && this.visual.config().links.betweenClusters && blocks.length > 0) {
      projectMeshes.update(this.linksBetweenProjects().filter(() => !isolation.active), this.blockBalls(blocks), new Set(), this.visual.config().links.particles, this.problems.enabled());
    } else projectMeshes.clear();
    linkMeshes.advance(now);
    nestedMeshes.advance(now);
    projectMeshes.advance(now);

    const selected = this.byKey.get(this.selected() ?? '');
    if (selected) this.camera.follow(selected.center);
    else if (this.selected() !== null) this.dropSelection();
  }

  /**
   * The names of the clusters inside the ones being looked at, for the nested spheres: their centre, and the colour of the
   * cluster around them. Worked out again only when the spheres or the level change.
   */
  private subLabelsOf(): readonly SubLabel[] {
    const solar = this.physics.solarClusters();
    const frontier = this.focus.frontier();
    if (this.subs.solar === solar && this.subs.frontier === frontier) return this.subs.list;
    if (this.physics.systemsKind() === 'cluster') return this.communityLabels(solar, frontier);

    const byId = new Map(solar.map((cluster) => [cluster.id, cluster]));
    const list: SubLabel[] = [];
    for (const cluster of solar) {
      if (frontier.has(cluster.id) || (cluster.id.startsWith('\u0000') && cluster.name === undefined)) continue;
      let above = cluster.parent;
      let hops = 1;
      while (above !== null && !frontier.has(above)) {
        above = byId.get(above)?.parent ?? null;
        hops++;
      }
      if (above === null) continue;
      list.push({ id: cluster.id, text: cluster.name ?? shortName(cluster.id), center: cluster.center, radius: cluster.radius, tier: hops === 1 ? 2 : 3, color: this.colors.get(above) ?? '#6b7a99' });
    }
    this.subs = { solar, frontier, list };
    return list;
  }

  /** The sub-clusters of the communities are named once they are big enough on the screen, in the colour of the cluster around them. */
  private communityLabels(solar: readonly SolarCluster[], frontier: unknown): readonly SubLabel[] {
    const byId = new Map(solar.map((cluster) => [cluster.id, cluster]));
    const list = solar
      .filter((cluster) => cluster.depth >= 2 && cluster.parent !== null && cluster.name !== undefined)
      .map((cluster): SubLabel => ({
        id: cluster.id,
        text: cluster.name ?? '',
        center: cluster.center,
        radius: cluster.radius,
        tier: 3,
        color: this.colors.get(byId.get(cluster.parent ?? '')?.id ?? '') ?? '#6b7a99',
      }));
    this.subs = { solar, frontier, list };
    return list;
  }

  /** Which cluster each node is in; the links are restyled when it changes. */
  private updateMembership(): void {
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

  /**
   * The arrows between the sub-clusters of every cluster, at every level of the hierarchy, and the spheres they join;
   * worked out again only when the clusters, the nodes or the links change.
   */
  private nestedArrows(): { links: readonly ScopedLink[]; balls: ReadonlyMap<string, Ball> } {
    const solar = this.physics.solarClusters();
    const links = this.graphs.links();
    const nodes = this.graphs.nodes();
    const share = this.visual.config().links.betweenMinShare;
    const known = this.nestedFor;
    if (known && known.solar === solar && known.links === links && known.nodes === nodes && known.share === share) return { links: known.links2, balls: known.balls };

    const parentOf = new Map(solar.map((cluster) => [cluster.id, cluster.parent] as const));
    const clusterOf = new Map<string, string>();
    for (const node of nodes) {
      const id = this.physics.systemOf(node)?.id;
      if (id != null && parentOf.has(id)) clusterOf.set(node.id, id);
    }
    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const found = nestedClusterLinks(usage, clusterOf, parentOf, { ...SUBSTANTIAL, minShare: share });
    const balls = new Map<string, Ball>(solar.map((cluster) => [cluster.id, { center: cluster.center, radius: cluster.radius }] as const));
    this.nestedFor = { solar, links, nodes, share, links2: found, balls };
    return { links: found, balls };
  }

  private holdFor: { solar: readonly SolarCluster[]; holding: (a: string, b: string) => boolean } | null = null;

  /** Whether one of two clusters of the layout is a folder of the other. */
  private nestedHold(): (a: string, b: string) => boolean {
    const solar = this.physics.solarClusters();
    if (this.holdFor?.solar !== solar) {
      const names = new Map(solar.flatMap((cluster) => (cluster.key === undefined ? [] : [[cluster.id, cluster.key] as const])));
      this.holdFor = { solar, holding: holdEachOtherBy(names) };
    }
    return this.holdFor.holding;
  }

  /** The arrows inside the clusters big enough on the screen to tell their parts apart, but not the ones the clusters at the level looked at already have. */
  private visibleNested(links: readonly ScopedLink[], balls: ReadonlyMap<string, Ball>, camera: THREE.PerspectiveCamera, height: number): ScopedLink[] {
    if (links.length === 0) return [];
    const viewHeight = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const eye = camera.getWorldPosition(new THREE.Vector3());
    const centre = new THREE.Vector3();
    const big = new Map<string, boolean>();
    const isBig = (scope: string): boolean => {
      const known = big.get(scope);
      if (known !== undefined) return known;
      const ball = balls.get(scope);
      centre.set(ball?.center.x ?? 0, ball?.center.y ?? 0, ball?.center.z ?? 0);
      const pixels = ball ? (ball.radius * height) / (Math.max(eye.distanceTo(centre), 1e-6) * viewHeight) : 0;
      big.set(scope, pixels >= NESTED_MIN_PX);
      return pixels >= NESTED_MIN_PX;
    };
    return links
      .filter((link) => !(this.byKey.has(link.from) && this.byKey.has(link.to)) && isBig(link.scope))
      .sort((a, b) => b.forward + b.backward - (a.forward + a.backward))
      .slice(0, MAX_NESTED_ARROWS);
  }

  /** The links between clusters, summed per pair; worked out again only when the clusters or the links change. */
  private linksBetweenClusters(): readonly ClusterLink[] {
    const links = this.graphs.links();
    const checked = this.checked();
    const selected = this.selected();
    const share = this.visual.config().links.betweenMinShare;
    const known = this.pairsFor;
    if (known && known.signature === this.membershipSignature && known.links === links && known.checked === checked && known.selected === selected && known.share === share) return this.pairs;

    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    // an arrow between two projects is drawn between their blocks (see linksBetweenProjects): one between clusters would cross them
    this.pairs = substantialLinks(clusterLinks(usage, this.membership, Infinity), (a, b) => showsDetail(checked, a, b) || a === selected || b === selected, { ...SUBSTANTIAL, minShare: share }).filter(
      (pair) => !this.inOtherProjects(pair.from, pair.to),
    );
    this.pairsFor = { signature: this.membershipSignature, links, checked, selected, share };
    const weights = this.pairs.map((pair) => pair.forward + pair.backward);
    this.arrowRange.set(weights.length === 0 ? null : { min: Math.min(...weights), max: Math.max(...weights) });
    return this.pairs;
  }

  /** Height of the text of a project title; with no project block, a share of the biggest cluster. */
  private nameReference(): number {
    const blocks = this.physics.blocks();
    if (blocks.length > 0) return Math.max(...blocks.map((block) => block.caption.lineHeight));
    return NAME_REFERENCE_SHARE * 2 * Math.max(0, ...this.bounds.map((cluster) => cluster.radius));
  }

  /** True when both clusters are known to be in a project and not the same one. */
  private inOtherProjects(a: string, b: string): boolean {
    const projectOf = (key: string): string | undefined => this.byKey.get(key)?.members.map((id) => this.nodeProject.get(id)).find((project) => project !== undefined);
    const first = projectOf(a);
    const second = projectOf(b);
    return first !== undefined && second !== undefined && first !== second;
  }

  /** The links between the project blocks, summed per pair. */
  private linksBetweenProjects(): readonly ClusterLink[] {
    const links = this.graphs.links();
    const share = this.visual.config().links.betweenMinShare;
    const known = this.projectPairs;
    if (known && known.links === links && known.nodes === this.nodeProject && known.share === share) return known.pairs;
    const usage = links.filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const pairs = substantialLinks(clusterLinks(usage, this.nodeProject, Infinity), () => false, { ...SUBSTANTIAL, minShare: share });
    this.projectPairs = { links, nodes: this.nodeProject, share, pairs };
    return pairs;
  }

  /** A project block as the ball an arrow joins: its middle, with its border for the end of the arrow. */
  private blockBalls(blocks: readonly ProjectBlock[]): ReadonlyMap<string, Ball> {
    if (this.ballsFor?.blocks === blocks) return this.ballsFor.balls;
    const balls = new Map(blocks.map((block) => [block.id, { center: block.center, radius: Math.min(block.width, block.height) / 2, half: { x: block.width / 2, y: block.height / 2 } }] as const));
    this.ballsFor = { blocks, balls };
    return balls;
  }

  private publish(): void {
    const entries = [...this.bounds]
      .sort((a, b) => b.size - a.size)
      .map((cluster): ClusterEntry => ({ key: cluster.key, group: cluster.group, label: clusterLabel(cluster), size: cluster.size, color: this.colors.get(cluster.group) ?? '#cccccc' }));
    const signature = entries.map((entry) => `${entry.key}:${entry.label}:${entry.size}:${entry.color}`).join('|');
    if (signature === this.listSignature) return;
    this.listSignature = signature;
    this.clusters.set(entries);
  }
}
