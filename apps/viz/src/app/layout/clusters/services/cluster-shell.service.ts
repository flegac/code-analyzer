import { ROLE_EDGE_KINDS } from '../../../graph/model/code-graph';
import chroma from 'chroma-js';
import { Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';
import * as THREE from 'three';

import { type ClusterBounds, clusterBounds, clusterLabel, clusterTitle, fitInRooms, footprintOf, isAnonymous } from '../operations/cluster-bounds';
import { snapToLayout } from '../operations/layout-bubbles';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN, CLUSTER_LINE } from '../../placement/operations/place-tables';
import { isFlatLayout } from '../../../views/model/visual-config';
import { ProjectFrames } from '../../../scene/clusters/project-frames';
import { ClusterToggles, type ClusterToggle, cardToggle } from '../../../scene/clusters/cluster-toggles';
import { ClusterEnd, type LinkEnds } from '../../../scene/clusters/cluster-ends';
import { type DrawnRegion, DrawnSpheres } from '../spheres/drawn-spheres';
import { ClusterNamer } from '../operations/cluster-namer';
import { boxAround, enclosing } from '../operations/framing';
import { subLabels } from '../../../scene/clusters/sub-label-list';
import { showsDetail } from '../operations/cluster-links';
import { MAX_KEPT, type Scope, keptWhole, levelsAround, scopeAround, scopeInside, seenSpheres } from '../operations/level-marks';
import { closable, closedSpheres, holders, sphereKey, unreadable } from '../operations/detail-level';
import { CARD_LINE_IN_RADII, CARD_PX, NAME_SEPARATOR, cardReach } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import { groupFlowColors } from '../operations/group-colors';
import { endpointId, type GraphLink } from '../../../graph/model/graph.model';
import type { ProjectBlock } from '../operations/project-block';
import { holdEachOther } from '../operations/enclosure';
import { type Ball, ClusterLinkMeshes } from '../../../scene/clusters/cluster-link-meshes';
import { ClusterShells } from '../../../scene/clusters/cluster-shells';
import { SubClusterLabels, type SubLabel } from '../../../scene/clusters/sub-cluster-labels';
import { belowCluster, ranksBeside, type TreeStep, walkTree } from '../operations/tree-walk';
import { ClusterFisheyeService, type Look } from './cluster-fisheye.service';
import { CameraService } from '../../../scene/services/camera.service';
import { ClusterArrowService, type ClusterView, plainWhenHolding } from './cluster-arrow.service';
import { type Neighbourhood, contextOf, neighbourhood, radiusAround } from '../operations/focus';
import type { ClusterLink } from '../operations/cluster-links';
import { isUtilities } from '../../../views/operations/blocks/utilities';
import { ClusterFocusService } from './cluster-focus.service';
import { ClusterService } from './cluster.service';
import { ancestorIds } from '../../../graph/operations/detail-cut';
import { clusterToken } from '../spheres/nested-clusters';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { partWeight } from '../../../analysis/operations/divergence';
import { problemColor } from '../../../analysis/operations/problem-color';
import { HighlightService } from '../../../analysis/services/highlight.service';
import { IsolationService } from './isolation.service';
import { ProblemService } from '../../../analysis/services/problem.service';
import { VaultFoldService } from '../../../views/services/vault-fold.service';
import { VisualService } from '../../../views/services/visual.service';
import { VAULT_ATTRIBUTE, VAULT_LAYER_ATTRIBUTE } from '../../../graph/model/vault';
import { VAULT_COLORS } from '../../../scene/nodes/attribute-colors';

/** Room left around a cluster that is brought into view. */
const FIT_PADDING = 1.15;
const LIST_REFRESH_MS = 250;
const DOUBLE_CLICK_MS = 400;
/** Without project blocks, the text of a name is this share of the side of the biggest cluster (the share a project title has of its block). */
const NAME_REFERENCE_SHARE = 0.07;
/** How far, in normalised device coordinates, the second click of a double click may be from the first. */
const DOUBLE_CLICK_REACH = 0.015;
/** How often the pointer is judged, and how much of the half height of the screen a sphere pointed at may take. */
const HOVER_EVERY_MS = 80;
const HOVER_MAX_SHARE = 0.6;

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
/** Smaller graphs are drawn whole, whatever the distance. */
const DETAIL_FROM = 800;
/** How often what is closed is judged again as the view moves. */
const DETAIL_EVERY_MS = 150;
const mixed = (colors: readonly string[] | undefined): string | undefined => (colors ? chroma.average([...colors], 'rgb').hex() : undefined);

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


/** Height on the screen from which the card of a hub reads as the name of its cluster, in pixels. */
const LEGIBLE_CARD_PX = 70;

@Injectable({ providedIn: 'root' })
export class ClusterShellService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly camera = inject(CameraService);
  private readonly focus = inject(ClusterFocusService);
  private readonly grouping = inject(ClusterService);
  private readonly visual = inject(VisualService);
  private readonly folds = inject(VaultFoldService);
  private readonly injector = inject(Injector);
  /** Whether the clusters are drawn as titled frames, like the project blocks: those of a Data Vault, titled with their hub or link. */
  private framed(): boolean {
    return this.physics.config().layout === 'vault' && this.physics.config().showClusters;
  }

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

  /** A hub or a link with no satellite is one table card, not a cluster: it has no frame and no fold button. */
  private hasSatellite(cluster: ClusterBounds): boolean {
    return cluster.members.some((id) => this.graphs.findNode(id)?.read<string>(VAULT_ATTRIBUTE) === 'satellite');
  }

  /** Draws (again, only when something moved or was renamed) the frames of the clusters, or removes them. */
  private drawFrames(clusters: readonly ClusterBounds[]): void {
    const frames = this.frames;
    if (!frames) return;
    const boxed = this.boxed() && this.physics.config().showClusters;
    const ended = boxed ? clusters.filter((cluster) => cluster.half) : [];
    const wanted = this.framed() ? ended : [];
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
    const look = this.framed()
      ? blocks.map((block) => [block.id, block.label, block.color ?? '', shapeOf(block.id, block.center, block.width, block.height)].join('|')).join(';')
      : ended.map((cluster) => shapeOf(cluster.key, cluster.center, 2 * cluster.half!.x, 2 * cluster.half!.y)).join(';');
    if (look === this.framesLook) return;
    this.framesLook = look;
    // the links stop at the borders of every drawn cluster, framed or not
    const alive = new Set(ended.map((cluster) => cluster.key));
    for (const key of [...this.clusterEnds.keys()]) if (!alive.has(key)) this.clusterEnds.delete(key);
    for (const cluster of ended) {
      const half = cluster.half!;
      const end = this.clusterEnds.get(cluster.key) ?? new ClusterEnd(cluster.key);
      end.place(cluster.center, 2 * half.x, 2 * half.y);
      this.clusterEnds.set(cluster.key, end);
    }
    this.linkRevision.update((revision) => revision + 1);
    if (blocks.length === 0) frames.clear();
    else frames.show(blocks);
  }

  /** Whether the clusters are drawn as rectangles: the cards of a data model or of a Data Vault in a plane. */
  private boxed(): boolean {
    return isFlatLayout(this.physics.config().layout);
  }

  /** A card reaches half its diagonal from its place, a point its radius: the spheres hold the cards whole. */
  private readonly extentOf = (node: GraphNode): number => {
    const card = cardReach(node);
    const reach = card === null ? (node.read<number>('radius') ?? 0) : card * this.visual.expectedRadius();
    return reach * (node.read<number>('zoom') ?? 1);
  };
  private readonly problems = inject(ProblemService);
  private readonly arrows = inject(ClusterArrowService);
  private readonly fisheye = inject(ClusterFisheyeService);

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
  /** The cluster under the pointer. */
  private readonly hovered = signal<string | null>(null);
  private hoveredAt = 0;
  private around: { key: string; pairs: readonly ClusterLink[]; found: Neighbourhood } | null = null;
  private kept: { all: unknown; hide: boolean; pairs: readonly ClusterLink[] } | null = null;
  /** The cluster framed with its neighbours, to tell a second request from the first. */
  private withContext: string | null = null;
  /** The cluster each sphere drawn belongs to. */
  private sphereCluster: ReadonlyMap<string, string> = new Map();
  /** Whether the inside of the clusters seen from afar is left out. */
  readonly detail = signal(true);
  private closed: ReadonlySet<string> = new Set();
  private closedNodes: ReadonlySet<string> = new Set();
  private held: { regions: unknown; nodes: number; spheres: readonly DrawnRegion[]; holders: ReadonlyMap<string, DrawnRegion> } = { regions: null, nodes: 0, spheres: [], holders: new Map() };
  private judgedAt = 0;
  private judgedLit: ReadonlySet<string> | undefined;
  /** What a link to another cluster stops at, in a Data Vault: the frame of that cluster, by the key of the cluster. */
  private readonly clusterEnds = new Map<string, ClusterEnd>();

  /**
   * Where a link is drawn between: in a Data Vault, a link between two clusters stops at the borders of their frames,
   * not at the cards. A link changing layer follows the same rule: the end inside a cluster stops at its frame, even
   * when the other end is a table outside every cluster.
   */
  endsOf(source: GraphNode, target: GraphNode): LinkEnds {
    if (!this.boxed() || !this.physics.config().showClusters) return { source, target };
    const [from, to] = [this.membership.get(source.id), this.membership.get(target.id)];
    const [start, end] = [from === undefined ? undefined : this.clusterEnds.get(from), to === undefined ? undefined : this.clusterEnds.get(to)];
    if (from === to || (!start && !end)) return { source, target };
    if (!this.framed()) return start && end ? { source: start.node, target: end.node } : { source, target };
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
    const keys = new Set(this.bounds.map((cluster) => cluster.key));
    for (const key of [...this.obstacleEnds.keys()]) if (!keys.has(key)) this.obstacleEnds.delete(key);
    const others = this.bounds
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

  /** The frames of the clusters of a Data Vault, titled with their hub or link, and what they were last drawn for. */
  private frames: ProjectFrames | null = null;
  private framesLook = '';
  /** The +/− buttons over those frames and over the cards a cluster is folded into. */
  private toggles: ClusterToggles | null = null;
  private subLabels: SubClusterLabels | null = null;
  private subs: { solar: unknown; frontier: unknown; closed: unknown; list: readonly SubLabel[] } = { solar: null, frontier: null, closed: null, list: [] };
  /** The sub-clusters drawn closed, with what to call those without a name. */
  private closedSubs: ReadonlyMap<string, string> = new Map();
  /** Whether what is too small is being left out. */
  private detailed = false;
  /** The spheres holding something the isolation keeps: the communities are not told by the ids it goes by. */
  private keptSpheres: ReadonlySet<string> = new Set();
  private readonly drawn = new DrawnSpheres();
  private bounds: readonly ClusterBounds[] = [];
  private colors: ReadonlyMap<unknown, string> = new Map();
  private lastName: { id: string; at: number; x: number; y: number } | null = null;
  private byKey = new Map<string, ClusterBounds>();
  private membership = new Map<string, string>();
  /** The sub-project of every node that has one. */
  private nodeProject = new Map<string, string>();
  private membershipSignature = '';
  /** The fewest and the most uses of the arrows between clusters now drawn: what their thickness goes from and to. */
  readonly arrowRange = this.arrows.range;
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

  /** True for a node not drawn: too small to be read. */
  closes(id: string): boolean {
    return this.closedNodes.has(id);
  }

  /** The element the keys went to and the cluster holding it, which stays in view around it. */
  private readonly entered = signal<{ node: string; holder: string } | null>(null);
  /** What the project frames show: all of them (undefined), none (null) or that of one sub-project. */
  readonly framedProject = signal<string | null | undefined>(undefined);

  private holderOfEntered(): string | null {
    const entered = this.entered();
    return entered && this.graphs.selected()?.id === entered.node ? entered.holder : null;
  }

  /** Stays inside `holder` with its element `node` picked, the holder filling the view. */
  enter(node: string, holder: string): void {
    this.entered.set({ node, holder });
    const sphere = this.levelsNow()?.current;
    if (sphere && !this.fisheye.active) this.camera.fitSphere(sphere.center, sphere.radius * FIT_PADDING);
  }

  private seenOf: readonly DrawnRegion[] | null = null;
  private seenNow: readonly DrawnRegion[] = [];

  /** The drawn spheres that are levels of their own. */
  private seen(): readonly DrawnRegion[] {
    const regions = this.drawn.regions();
    if (regions !== this.seenOf) [this.seenOf, this.seenNow] = [regions, seenSpheres(regions)];
    return this.seenNow;
  }

  /** The sphere of the cluster looked at, with the one around it and those inside; null with no cluster, or with frames. */
  private levelsNow() {
    const key = this.region() ?? this.holderOfEntered();
    if (key === null || this.boxed()) return null;
    const regions = this.seen();
    const direct = levelsAround(regions, key);
    if (direct) return direct;
    // in the communities a cluster of the first level is not keyed as its sphere is: found by one of its nodes
    const parents = new Map(regions.map((sphere) => [sphere.id, sphere] as const));
    const starts = new Set(
      this.graphs.nodes().filter((node) => this.membership.get(node.id) === key).map((node) => {
        let id = this.physics.systemOf(node)?.id ?? null;
        while (id !== null && (parents.get(id)?.depth ?? 0) > 1) id = parents.get(id)!.parent;
        return id;
      }),
    );
    // a whole sub-project starts apart, in its folders: none of them stands for it
    const [id] = starts;
    return starts.size !== 1 || id === null ? null : levelsAround(regions, id);
  }

  /**
   * With a cluster looked at, what is left in view: its parent, itself, those beside it and those inside it. The
   * spheres of the first level are not keyed as their clusters in the communities: both are listed.
   */
  private scopeNow(): Scope | null {
    const region = this.region();
    const key = region ?? this.holderOfEntered();
    if (key === null || this.boxed()) return null;
    const inputs = [key, region === null, this.membershipSignature, this.graphs.nodes().length, this.physics.solarClusters()];
    if (inputs.every((value, index) => value === this.scopedFrom[index])) return this.scoped;
    this.scopedFrom = inputs;
    const project = new Map(this.graphs.nodes().map((node) => [node.id, node.read<string>('project')] as const));
    const paths = this.treePaths();
    const home = paths.find((path) => path.some((step) => step.id === key));
    // the clusters of another sub-project are not beside this one
    const own = home ? paths.filter((path) => project.get(path.at(-1)!.id) === project.get(home.at(-1)!.id)) : [];
    const found = home ? (region === null ? scopeInside : scopeAround)(own, key) : null;
    if (!found) return (this.scoped = null);
    const solar = new Map(this.physics.solarClusters().map((sphere) => [sphere.id, sphere.parent] as const));
    const clusters = new Set(found.clusters);
    // the sphere of the holder, which in the communities is not keyed as its cluster is
    const holders = new Set(found.holder === null ? [] : [found.holder]);
    for (const node of this.graphs.nodes()) {
      const top = this.membership.get(node.id);
      if (top === undefined || !found.clusters.has(top)) continue;
      let id = this.physics.systemOf(node)?.id ?? null;
      while (id !== null && solar.get(id) != null && solar.get(solar.get(id)!) != null) id = solar.get(id)!;
      if (id !== null) clusters.add(id);
      if (id !== null && top === found.holder) holders.add(id);
    }
    // several: a whole sub-project, whose folders are what is inside it, not itself
    if (holders.size > 2) for (const id of holders) if (id !== found.holder) holders.delete(id);
    this.scopedHolders = holders;
    this.scopedProject = home && found.holder === null ? (project.get(home.at(-1)!.id) ?? null) : null;
    return (this.scoped = { clusters, nodes: found.nodes, holder: found.holder });
  }

  private scopedFrom: readonly unknown[] = [];
  private scoped: Scope | null = null;
  private scopedHolders: ReadonlySet<string> = new Set();
  private scopedProject: string | null = null;

  /** The sphere looked at and the one holding it, when its nodes can be moved: they are placed by the layout alone. */
  private lookNow(): Look | null {
    if (this.graphs.revealing() || this.graphs.graph.cooldownTicks() > 0) return null;
    const current = this.levelsNow()?.current;
    // with an element walked to, the nodes the holder has of its own are the ones looked at
    if (this.region() === null) {
      const holder = this.holderOfEntered();
      const around = current?.id ?? (holder === null ? null : this.outermostOf(holder));
      const first = (): TreeStep | null => walkTree(this.treePaths(), { kind: 'cluster', id: holder! }, 'down');
      return around === null ? null : { current: '', holder: around, ranks: () => this.ranksOf(first()) };
    }
    const region = this.region()!;
    return current?.parent == null ? null : { current: current.id, holder: current.parent, ranks: () => this.ranksOf({ kind: 'cluster', id: region }) };
  }

  private ranksOf(step: TreeStep | null): ReadonlyMap<string, number> {
    return step ? ranksBeside(this.treePaths(), step) : new Map();
  }

  /** The sphere around the whole sub-project of a cluster of the first level. */
  private outermostOf(cluster: string): string | null {
    const node = this.graphs.nodes().find((candidate) => this.membership.get(candidate.id) === cluster);
    const parents = new Map(this.physics.solarClusters().map((sphere) => [sphere.id, sphere.parent] as const));
    let id = node ? (this.physics.systemOf(node)?.id ?? null) : null;
    while (id !== null && parents.get(id) != null) id = parents.get(id)!;
    return id;
  }

  /** The spheres the arrows between sub-clusters join: where they are drawn, when some have been moved. */
  private nestedBalls(): ReadonlyMap<string, Ball> {
    if (!this.fisheye.active) return this.arrows.nested().balls;
    return new Map(this.drawn.regions().map((sphere) => [sphere.id, sphere] as const));
  }

  /** The cluster holding the one looked at, when it is one. */
  private holderCluster(): string | null {
    const current = this.levelsNow()?.current;
    if (!current) return null;
    // with an element walked to, its cluster is the one holding what is looked at
    const holder = this.region() === null ? current.id : current.parent;
    if (holder === null) return null;
    const own = this.sphereCluster.get(holder);
    if (own !== undefined) return own;
    // the sphere of a whole sub-project is no key of its own: it is a cluster when all it holds is of that one
    const held = new Set(this.seen().flatMap((sphere) => (sphere.parent === holder ? [this.sphereCluster.get(sphere.id) ?? []].flat() : [])));
    return held.size === 1 ? [...held][0] : null;
  }

  /** Leaves out the nodes too small to be read, and draws plain the spheres that then have nothing to show. */
  private judgeDetail(shells: ClusterShells, camera: THREE.PerspectiveCamera, height: number, nodes: readonly GraphNode[], lit: ReadonlySet<string> | undefined): void {
    const now = performance.now();
    if (now - this.judgedAt < DETAIL_EVERY_MS && lit === this.judgedLit) return;
    this.judgedAt = now;
    this.judgedLit = lit;
    const wanted = this.detail() && nodes.length >= DETAIL_FROM && !this.boxed() && !this.graphs.revealing();
    const regions = this.drawn.regions();
    const scope = this.scopeNow();
    if ((wanted || scope) && (this.held.regions !== regions || this.held.nodes !== nodes.length)) {
      const spheres = closable(regions);
      this.held = { regions, nodes: nodes.length, spheres, holders: holders(nodes, spheres) };
    }
    const pixels = height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    const folded = wanted ? closedSpheres(this.held.spheres, camera.position, pixels, this.closed) : new Set<DrawnRegion>();
    this.closed = new Set([...folded].map(sphereKey));
    const hidden = wanted ? unreadable(nodes, camera.position, pixels, CARD_LINE_IN_RADII * this.visual.expectedRadius(), this.closedNodes, (node) => this.graphs.findNode(node.id)?.read<number>('zoom') ?? 1) : new Set<string>();
    const selected = this.graphs.selected()?.id;
    if (selected !== undefined) hidden.delete(selected);
    // the cluster looked at is seen whole: coming close enough to read it would leave most of it out of the view
    const current = this.region();
    if (wanted && current !== null) for (const id of keptWhole(this.treePaths(), current)) hidden.delete(id);
    if (wanted && current === null && scope && scope.nodes.size <= MAX_KEPT) for (const id of scope.nodes) hidden.delete(id);
    if (scope) for (const node of nodes) if (!scope.nodes.has(node.id) && node.id !== selected) hidden.add(node.id);
    this.detailed = wanted;
    this.showPlain(shells, wanted || scope !== null, folded, hidden, lit, scope);
    if (hidden.size === this.closedNodes.size && [...hidden].every((id) => this.closedNodes.has(id))) return;
    this.closedNodes = hidden;
    this.linkRevision.update((revision) => revision + 1);
  }

  /**
   * The spheres none of whose nodes is drawn, plain: the clusters, the sub-clusters, and deeper the ones inside a sphere
   * big on the screen. Below the clusters, only those whose name is written: a sphere without one says nothing.
   */
  private showPlain(shells: ClusterShells, wanted: boolean, folded: ReadonlySet<DrawnRegion>, hidden: ReadonlySet<string>, lit: ReadonlySet<string> | undefined, scope: Scope | null): void {
    const isolated = this.injector.get(IsolationService).view();
    const byId = new Map(this.held.spheres.map((sphere) => [sphere.id, sphere]));
    const above = (sphere: DrawnRegion): DrawnRegion | undefined => byId.get(sphere.parent ?? '');
    const live = new Set<DrawnRegion>();
    const inside = new Map<DrawnRegion, { id: string; color: string; name: string }[]>();
    for (const [id, holder] of wanted ? this.held.holders : []) {
      if (!scope && !(isolated?.shown.has(id) ?? true)) continue;
      const node = this.graphs.findNode(id);
      const found = { id, color: node?.read<string>('color') ?? '#6b7a99', name: node?.read<string>('name') ?? id };
      for (let sphere: DrawnRegion | undefined = holder; sphere; sphere = above(sphere)) {
        if (!hidden.has(id)) live.add(sphere);
        const list = inside.get(sphere);
        if (list) list.push(found);
        else inside.set(sphere, [found]);
      }
    }
    this.keptSpheres = new Set([...inside.keys()].map((sphere) => sphere.id));
    this.sphereCluster = new Map([...inside].map(([sphere, held]) => [sphere.id, this.membership.get(held[0].id) ?? ''] as const));
    const plain = [...inside.keys()].filter((sphere) => !live.has(sphere)
      && (scope ? scope.clusters.has(sphere.id) && sphere.id !== this.region() : sphere.depth <= 2 || !folded.has(above(sphere)!)));
    const subs = new Map(plain.filter((sphere) => sphere.depth > 1).map((sphere) => [sphere.id, inside.get(sphere)![0].name] as const));
    if (subs.size !== this.closedSubs.size || [...subs.keys()].some((id) => !this.closedSubs.has(id))) this.closedSubs = subs;
    const named = !this.physics.config().showClusterNames;
    // with a cluster looked at, the closed spheres in front of it would hide what it holds: all of them fade
    shells.showClosed(plain.filter((sphere) => sphere.depth === 1 || scope !== null || named || this.subLabels?.shows(sphere.id))
      .map((sphere) => ({ center: sphere.center, radius: sphere.radius, depth: sphere.depth, color: this.closedColor(inside.get(sphere)), faded: !this.fisheye.active && (this.region() !== null ? this.sphereCluster.get(sphere.id) !== this.region() : lit !== undefined && !lit.has(this.sphereCluster.get(sphere.id) ?? '')) })));
  }

  /** The mix of what a closed sphere holds; under the comparison, how much of it differs. */
  private closedColor(held: readonly { id: string; color: string }[] | undefined): string | undefined {
    const highlight = this.injector.get(HighlightService);
    if (!held || !highlight.divergence()) return mixed(held?.map((one) => one.color));
    return problemColor(partWeight(held.flatMap((one) => highlight.metricWeight(one.id) ?? [])));
  }

  /** Adds the shells to the scene and starts following them; returns a function undoing it. */
  start(): () => void {
    const shells = new ClusterShells();
    const frames = new ProjectFrames();
    const toggles = new ClusterToggles();
    this.frames = frames;
    this.toggles = toggles;
    const linkMeshes = new ClusterLinkMeshes();
    const nestedMeshes = new ClusterLinkMeshes(true);
    const projectMeshes = new ClusterLinkMeshes();
    const subLabels = new SubClusterLabels();
    this.subLabels = subLabels;
    this.shells = shells;
    const graph = this.graphs.graph;
    graph.scene().add(shells.group, frames.group, toggles.group, linkMeshes.group, nestedMeshes.group, projectMeshes.group, subLabels.group);

    let frame = requestAnimationFrame(function loop() {
      tick();
      frame = requestAnimationFrame(loop);
    });
    const tick = () => this.tick(shells, linkMeshes, nestedMeshes, projectMeshes);
    const listTimer = setInterval(() => this.publish(), LIST_REFRESH_MS);

    return () => {
      cancelAnimationFrame(frame);
      clearInterval(listTimer);
      graph.scene().remove(shells.group, frames.group, toggles.group, linkMeshes.group, nestedMeshes.group, projectMeshes.group, subLabels.group);
      shells.dispose();
      frames.clear();
      toggles.dispose();
      this.toggles = null;
      this.frames = null;
      this.framesLook = '';
      projectMeshes.dispose();
      linkMeshes.dispose();
      nestedMeshes.dispose();
      subLabels.dispose();
      this.subLabels = null;
      this.shells = null;
      this.bounds = [];
      this.byKey = new Map();
      this.membership = new Map();
      this.closed = new Set();
      this.closedNodes = new Set();
      this.held = { regions: null, nodes: 0, spheres: [], holders: new Map() };
      this.dropSelection();
    };
  }

  select(key: string): void {
    const cluster = this.byKey.get(key);
    if (!cluster) return;
    this.graphs.select(null);
    // asked for again while shown with its neighbours: the cluster alone, closer
    const alone = this.selected() === key && this.withContext === key;
    this.selected.set(key);
    this.region.set(key);
    this.withContext = alone ? null : key;
    const inView = this.scopeNow()?.clusters;
    this.fisheye.frame();
    // at the outermost level, what holds the cluster is its sub-project: all the clusters of it are framed, the same
    // view from one to the next; deeper, the fisheye frames the sphere holding the cluster
    if (inView && !alone) {
      const { center, radius } = enclosing(this.bounds.filter((other) => inView.has(other.key)));
      this.camera.fitSphere(center, radius * FIT_PADDING);
    } else {
      // rectangles in a plane: the cluster with those it exchanges most with
      const around = alone ? [] : contextOf(this.arrowsAround(key), key).flatMap((other) => this.byKey.get(other) ?? []);
      this.camera.fitSphere(cluster.center, radiusAround(cluster, around) * FIT_PADDING);
    }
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
    this.withContext = null;
    this.entered.set(null);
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
      const { center, width, height } = boxAround([...blocks, ...this.physics.languageBoxes()]);
      this.camera.fitBox(center, width, height);
    } else if (root) this.camera.fitSphere(root.center, root.radius);
    else this.camera.zoomToFit(durationMs);
  }

  /** The checked clusters in view, or the whole scene when none is checked. */
  fit(): void {
    if (this.checked().size > 0) this.fitChecked();
    else this.showAll();
  }

  /**
   * The way down to every node drawn: its cluster of the level looked at, the spheres inside it, the node itself. A
   * node that is in no cluster is left out.
   */
  treePaths(): TreeStep[][] {
    const parents = new Map(this.physics.solarClusters().map((solar) => [solar.id, solar.parent] as const));
    const passed = new Set(this.drawn.regions().filter((sphere) => sphere.depth > 0 && !sphere.shown).map((sphere) => sphere.id));
    const elements = this.graphs.nodes().flatMap((node) => {
      const top = this.membership.get(node.id);
      if (top === undefined) return [];
      const chain: string[] = [];
      // the outermost sphere holds everything: it is not a level
      for (let id = this.physics.systemOf(node)?.id ?? null; id !== null && (parents.get(id) ?? null) !== null; id = parents.get(id)!) chain.unshift(id);
      return [{ node, top, chain }];
    });
    const below = belowCluster(elements);
    const uses = new Map<string, number>();
    for (const link of this.graphs.links()) {
      if (link.label !== 'relation') continue;
      const target = endpointId(link.target);
      uses.set(target, (uses.get(target) ?? 0) + (link.count ?? 1));
    }
    return elements.map(({ node, top }, index) => {
      const inside = below[index].filter((id) => id !== node.id && !passed.has(id));
      const home = node.read<string>('project');
      return [...[top, ...inside].map((id): TreeStep => ({ id, kind: 'cluster', home })), { id: node.id, kind: 'node' as const, uses: uses.get(node.id) ?? 0 }];
    });
  }

  /** Moves the camera to the checked clusters together. */
  fitChecked(): void {
    const checked = this.bounds.filter((cluster) => this.checked().has(cluster.key));
    if (checked.length === 0) return;
    const { center, radius } = enclosing(checked);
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
    const { center, radius } = enclosing(inside.map((node) => ({ center: { x: node.x, y: node.y, z: node.z }, radius: this.extentOf(node) })));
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
    const alone = this.region() === id && this.withContext === id;
    this.mark(id);
    this.withContext = alone ? null : id;
    const holder = alone ? undefined : this.levelsNow()?.parent;
    const framed = holder ?? region;
    this.camera.fitSphere(framed.center, framed.radius * FIT_PADDING);
    this.fisheye.frame();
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
    if (!this.physics.config().showClusters || link.label !== 'relation' || this.visual.config().links.interCluster || ROLE_EDGE_KINDS.has(link.kind ?? '')) return false;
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

  /**
   * Looks at the cluster whose name or sphere is under the pointer; null when the pointer leaves. A sphere filling the
   * screen is what one is inside of, not what one points at.
   */
  hover(pointer: { x: number; y: number } | null): void {
    const now = performance.now();
    if (pointer && now - this.hoveredAt < HOVER_EVERY_MS) return;
    this.hoveredAt = now;
    this.hovered.set(pointer ? this.hoveredKey(pointer) : null);
  }

  private hoveredKey(pointer: { x: number; y: number }): string | null {
    if (!this.shells || !this.graphs.ready()) return null;
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const named = this.shells.nameAt(pointer, camera);
    if (named) return named.key;
    const cluster = this.byKey.get(this.clusterAt(pointer) ?? '');
    if (!cluster) return null;
    const distance = camera.position.distanceTo(new THREE.Vector3(cluster.center.x, cluster.center.y, cluster.center.z));
    const share = cluster.radius / (Math.max(distance, 1e-6) * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    return share < HOVER_MAX_SHARE ? cluster.key : null;
  }

  /** Every use between the clusters drawn, for the dependency matrix. */
  exchanges(): readonly ClusterLink[] {
    return this.arrows.all(this.view());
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

  /** The exchanges a cluster is shown with: the shared utilities are used from everywhere, and left out unless it is one. */
  private arrowsAround(key: string): readonly ClusterLink[] {
    const all = this.arrows.all(this.view());
    const hide = !this.visual.config().links.utilityArrows && !isUtilities(key);
    if (this.kept?.all !== all || this.kept.hide !== hide) this.kept = { all, hide, pairs: hide ? all.filter((pair) => !isUtilities(pair.from) && !isUtilities(pair.to)) : all };
    return this.kept.pairs;
  }

  /** What the cluster looked at (under the pointer, else picked) exchanges; null when none, or with no arrows to show it. */
  private neighbourhoodNow(): Neighbourhood | null {
    const key = this.hovered() ?? this.selected();
    if (key === null || !this.byKey.has(key) || this.boxed() || !this.physics.config().showClusters || !this.visual.config().links.betweenClusters) return null;
    const pairs = this.arrowsAround(key);
    if (this.around?.pairs !== pairs || this.around.key !== key) this.around = { key, pairs, found: neighbourhood(pairs, key) };
    // with nothing exchanged (the sub-projects of a view by folders), fading the rest would tell nothing
    return this.around.found.links.length > 0 ? this.around.found : null;
  }

  /** The relations of the picked cluster when it is below the first level, with the spheres their arrows join. */
  private relationsBelow(top: ReadonlyMap<string, Ball>): { key: string; links: readonly ClusterLink[]; balls: ReadonlyMap<string, Ball> } | null {
    const key = this.region();
    if (key === null || this.byKey.has(key) || this.boxed() || !this.physics.config().showClusters || !this.visual.config().links.betweenClusters) return null;
    const links = this.arrows.of(key, `${this.membershipSignature}#${this.graphs.nodes().length}`, () => new Map(this.treePaths().map((path) => [path.at(-1)!.id, path.slice(0, -1).map((step) => step.id)])));
    if (links.length === 0) return null;
    const spheres = this.nestedBalls();
    const balls = new Map(links.flatMap(({ from, to }) => [from, to]).flatMap((id) => {
      const ball = top.get(id) ?? spheres.get(id);
      return ball ? [[id, ball] as const] : [];
    }));
    return { key, links, balls };
  }

  /** Whether a cluster name is under `pointer`: it can be clicked. */
  overName(pointer: { x: number; y: number }): boolean {
    if (!this.shells || !this.graphs.ready()) return false;
    const camera = this.graphs.graph.camera();
    return this.shells.nameAt(pointer, camera) !== null || (this.subLabels?.nameAt(pointer, camera) ?? null) !== null;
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

  /** The cluster whose +/− button is under the pointer (in normalised device coordinates), if any. */
  toggleAt(pointer: { x: number; y: number }): string | null {
    const toggles = this.toggles;
    if (!toggles || !this.graphs.ready()) return null;
    return toggles.pick(pointer, this.graphs.graph.camera());
  }

  /** Puts a `−` on every vault cluster frame and a `+` on every card a cluster is folded into. */
  private drawToggles(clusters: readonly ClusterBounds[]): void {
    const toggles = this.toggles;
    if (!toggles) return;
    if (this.physics.config().layout !== 'vault') {
      toggles.clear();
      return;
    }
    const unit = this.visual.expectedRadius();
    const size = 2 * unit;
    const entries: ClusterToggle[] = [];
    if (this.framed()) for (const cluster of clusters) {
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

  /** A cluster is the whole system of spheres it is drawn on, with one name at its middle, unless the systems are sub-projects. */
  private cutBySpheres(): boolean {
    const kind = this.physics.systemsKind();
    return kind !== 'hierarchy' && kind !== 'cluster';
  }

  /**
   * A cluster of a Data Vault is named after its hub (or link): once the card of that hub stands big enough on the
   * screen for its title to be read, the name over the cluster would only say it again.
   */
  private namedByItsCard(camera: THREE.PerspectiveCamera, height: number): ((cluster: ClusterBounds) => boolean) | undefined {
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

  private measuredAt = 0;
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
        this.toggles?.clear();
      }
      if (this.closedNodes.size > 0) {
        this.closed = new Set();
        this.closedNodes = new Set();
        this.closedSubs = new Map();
        shells.showClosed([]);
        this.linkRevision.update((revision) => revision + 1);
      }
      return;
    }

    const nodes = this.graphs.revealing() ? this.graphs.nodes().filter((node) => Number.isFinite(node.x + node.y + node.z)) : this.graphs.nodes();
    const now = performance.now();
    if (this.fisheye.update(this.lookNow(), this.seen(), now)) {
      // spheres and names follow the nodes at every frame while they move
      this.drawn.invalidate();
      this.measuredAt = -Infinity;
    }
    // measured again only when something they are measured from has changed: the places of the nodes, the settings,
    // the links, the systems and blocks of the placement. A turn of the view changes none of them
    const inputs = [positionsSum(nodes), nodes.length, this.physics.config(), this.visual.config(), this.graphs.links(), this.physics.solarClusters(), this.physics.blocks(), this.graphs.revealing()];
    const changed = inputs.length !== this.measuredFrom.length || inputs.some((value, index) => value !== this.measuredFrom[index]);
    if ((changed && now - this.measuredAt >= BOUNDS_EVERY_MS) || this.bounds.length === 0) {
      this.measuredAt = now;
      this.measuredFrom = inputs;
      const measured = this.withNames(
        fitInRooms(
          snapToLayout(
            clusterBounds(nodes, {
              // every hub and link is a cluster of its own in the vault, even with no satellite around it
              minSize: this.framed() ? 1 : clusterMinSize,
              spheresOf: this.cutBySpheres() ? (node) => this.physics.systemOf(node) : undefined,
              extentOf: this.extentOf,
              // the clusters of cards in a plane (data model, Data Vault) are rectangles round their cards
              ...(this.boxed() ? { boxOf: (node: GraphNode) => footprintOf(node, this.visual.expectedRadius()), boxMargin: CLUSTER_BOX_MARGIN * this.visual.expectedRadius(), boxAbove: this.framed() ? CLUSTER_BAND * this.visual.expectedRadius() : 0 } : {}),
            }),
            // moved spheres are apart already: they must not be put back in the room of the layout
            this.drawn.of(this.physics.solarClusters(), nodes, (node) => this.physics.systemOf(node), this.extentOf, now, !this.fisheye.active, this.fisheye.pinned),
            (id) => this.drawn.clusterOf(id),
          ),
          this.physics.blocks(),
        ),
        nodes,
      );
      this.bounds = this.framed() ? measured.filter((cluster) => this.hasSatellite(cluster)) : measured;
      this.byKey = new Map(this.bounds.map((cluster) => [cluster.key, cluster]));
      this.nodeProject = new Map(nodes.flatMap((node) => {
        const project = node.read<string>('project');
        return project === null ? [] : [[node.id, project] as const];
      }));
      this.updateMembership();
      // the same colours as the nodes: the flow of the uses between the clusters, the central and the external apart
      const all = this.graphs.nodes();
      this.colors = groupFlowColors(
        all.map((node) => ({ id: node.id, group: node.read('group') })),
        this.graphs
          .links()
          .filter((link) => link.label === 'relation')
          .map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 })),
      );
    }

    const isolation = this.injector.get(IsolationService);
    const scope = this.scopeNow();
    const inScope = (id: string): boolean => scope?.clusters.has(id) ?? true;
    const drawn = scope
      ? this.bounds.filter((cluster) => inScope(cluster.key))
      : isolation.active ? this.bounds.filter((cluster) => isolation.showsAny(cluster.members)) : this.bounds;
    const drawnByKey = scope || isolation.active ? new Map(drawn.map((cluster) => [cluster.key, cluster] as const)) : this.byKey;
    this.camera.limit(scope && !this.boxed() && drawn.length > 0 ? enclosing(drawn) : null);
    const camera = this.graphs.graph.camera() as THREE.PerspectiveCamera;
    const screen = this.graphs.graph.renderer().domElement;
    const focused = this.selected() !== null || this.focus.scope().length > 0;
    const boundaries = showClusters && this.physics.config().constraints.showSpheres;
    const reference = this.nameReference();
    const around = this.neighbourhoodNow();
    const lit = around?.lit;
    const namedByItself = this.namedByItsCard(camera, screen.clientHeight);
    shells.update(drawn, this.colors, this.selected(), this.checked(), {
      namedByItself,
      lit,
      spheres: boundaries,
      sphereColors: this.physics.config().constraints.sphereColors,
      names: showClusterNames,
      framed: this.framed(),
      // the name of the one holding the cluster looked at would be written over it: it goes to its edge
      crowned: this.fisheye.active ? this.holderCluster() : null,
      view: { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight) },
      focused,
      reference,
    });
    this.drawFrames(drawn);
    this.drawToggles(drawn);
    this.judgeDetail(shells, camera, screen.clientHeight, nodes, lit);
    const levels = this.levelsNow();
    // around an element walked to, what holds its cluster is out of the view: no ring for it
    shells.showLevels(levels && this.region() === null ? { ...levels, parent: null } : levels, camera);
    this.framedProject.set(scope ? this.scopedProject : undefined);
    const subs = scope
      ? this.subLabelsOf().filter((sub) => inScope(sub.id))
      : this.subLabelsOf().filter((sub) => isolation.keepsCluster(sub.id) || (this.detailed && this.keptSpheres.has(sub.id)))
        .filter((sub) => !lit || lit.has(this.sphereCluster.get(sub.id) ?? ''));
    if (showClusterNames) this.subLabels?.update(subs, { camera, width: Math.max(1, screen.clientWidth), height: Math.max(1, screen.clientHeight), focused, reference }, this.checked());
    else this.subLabels?.clear();
    const bubbles = !scope && this.detailed && showClusterNames ? subs.filter((one) => this.subLabels?.shows(one.id)) : subs;
    shells.showSubBubbles(boundaries ? bubbles : [], this.physics.config().constraints.sphereColors);
    const below = around ? null : this.relationsBelow(drawnByKey);
    // only between what the holder holds: no arrow reaches the holder itself, nor beyond it
    const isEnd = (id: string): boolean => inScope(id) && !(scope !== null && this.scopedHolders.has(id));
    const both = <T extends { from: string; to: string }>(links: readonly T[]): T[] => links.filter((link) => isEnd(link.from) && isEnd(link.to));
    if (around) linkMeshes.update(both(around.links), drawnByKey, this.checked(), false, around.key);
    else if (below) linkMeshes.update(both(below.links), below.balls, new Set(), false, below.key);
    else if (showClusters && this.visual.config().links.betweenClusters) linkMeshes.update(
        both(plainWhenHolding(this.arrows.between(this.view()), holdEachOther)).filter((pair) => !isolation.active || ((drawnByKey.get(pair.from)?.members.some((id) => isolation.touches([id])) ?? false) || (drawnByKey.get(pair.to)?.members.some((id) => isolation.touches([id])) ?? false))),
        drawnByKey,
        this.checked(), this.problems.judgesDirections());
    else linkMeshes.clear();
    if (!around && !below && showClusters && this.visual.config().links.betweenClusters) {
      const { links } = this.arrows.nested();
      const balls = this.nestedBalls();
      nestedMeshes.update(both(plainWhenHolding(this.arrows.visible(links, balls, camera, screen.clientHeight, this.byKey), this.arrows.nestedHold())).filter((link) => scope !== null || (isolation.keepsCluster(link.from) && isolation.keepsCluster(link.to))), balls, new Set(), this.problems.judgesDirections());
    } else nestedMeshes.clear();

    const blocks = this.physics.blocks();
    if (!around && !scope && showClusters && this.visual.config().links.betweenClusters && blocks.length > 0) {
      projectMeshes.update(this.arrows.betweenProjects(this.view()).filter(() => !isolation.active), this.arrows.blockBalls(blocks), new Set(), this.problems.judgesDirections());
    } else projectMeshes.clear();

    const selected = this.byKey.get(this.selected() ?? '');
    if (!selected) {
      if (this.selected() !== null) this.dropSelection();
    } else if (!scope) this.camera.follow(selected.center);
  }

  /**
   * The names of the clusters inside the ones being looked at, for the nested spheres. Worked out again only when the
   * spheres or the level change.
   */
  private subLabelsOf(): readonly SubLabel[] {
    const solar = this.drawn.regions();
    const frontier = this.focus.frontier();
    if (this.subs.solar === solar && this.subs.frontier === frontier && this.subs.closed === this.closedSubs) return this.subs.list;
    const list = subLabels(solar, frontier, this.physics.systemsKind() === 'cluster', (id) => this.colors.get(id), this.closedSubs);
    this.subs = { solar, frontier, closed: this.closedSubs, list };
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

  /** What the arrows between clusters are worked out from. */
  private view(): ClusterView {
    return { membership: this.membership, signature: this.membershipSignature, byKey: this.byKey, nodeProject: this.nodeProject, checked: this.checked(), selected: this.selected() };
  }

  /** Height of the text of a project title; with no project block, a share of the biggest cluster. */
  private nameReference(): number {
    const blocks = this.physics.blocks();
    if (blocks.length > 0) return Math.max(...blocks.map((block) => block.caption.lineHeight));
    return NAME_REFERENCE_SHARE * 2 * Math.max(0, ...this.bounds.map((cluster) => cluster.radius));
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
