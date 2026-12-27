import chroma from 'chroma-js';
import { Injectable, Injector, inject, signal } from '@angular/core';
import * as THREE from 'three';
import { type DrawnRegion } from '../spheres/drawn-spheres';
import { subLabels } from '../../../scene/clusters/sub-label-list';
import { MAX_KEPT, type Scope, keptWhole } from '../operations/level-marks';
import { closable, closedSpheres, holders, sphereKey, unreadable } from '../operations/detail-level';
import { CARD_LINE_IN_RADII } from '../../../graph/model/data-class';
import type { GraphNode } from '../../../graph/model/graph-node';
import { ClusterShells } from '../../../scene/clusters/cluster-shells';
import { type SubLabel } from '../../../scene/clusters/sub-cluster-labels';
import { ClusterFisheyeService } from './cluster-fisheye.service';
import { ClusterFocusService } from './cluster-focus.service';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { partWeight } from '../../../analysis/operations/divergence';
import { problemColor } from '../../../analysis/operations/problem-color';
import { HighlightService } from '../../../analysis/services/highlight.service';
import { IsolationService } from './isolation.service';
import { VisualService } from '../../../views/services/visual.service';
import { ClusterStoreService } from './cluster-store.service';
import { ClusterLevelsService } from './cluster-levels.service';

/** Smaller graphs are drawn whole, whatever the distance. */
const DETAIL_FROM = 800;

/** How often what is closed is judged again as the view moves. */
const DETAIL_EVERY_MS = 150;

const mixed = (colors: readonly string[] | undefined): string | undefined => (colors ? chroma.average([...colors], 'rgb').hex() : undefined);

/** What is too small to be read: the nodes left out and the spheres drawn plain instead. */
@Injectable({ providedIn: 'root' })
export class ClusterDetailService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly focus = inject(ClusterFocusService);
  private readonly visual = inject(VisualService);
  private readonly injector = inject(Injector);
  private readonly fisheye = inject(ClusterFisheyeService);
  private readonly store = inject(ClusterStoreService);
  private readonly levels = inject(ClusterLevelsService);

  /** The cluster each sphere drawn belongs to. */
  sphereCluster: ReadonlyMap<string, string> = new Map();

  /** Whether the inside of the clusters seen from afar is left out. */
  readonly detail = signal(true);

  private closed: ReadonlySet<string> = new Set();

  private closedNodes: ReadonlySet<string> = new Set();

  private held: { regions: unknown; nodes: number; spheres: readonly DrawnRegion[]; holders: ReadonlyMap<string, DrawnRegion> } = { regions: null, nodes: 0, spheres: [], holders: new Map() };

  private judgedAt = 0;

  private judgedLit: ReadonlySet<string> | undefined;

  private subs: { solar: unknown; frontier: unknown; closed: unknown; list: readonly SubLabel[] } = { solar: null, frontier: null, closed: null, list: [] };

  /** The sub-clusters drawn closed, with what to call those without a name. */
  private closedSubs: ReadonlyMap<string, string> = new Map();

  /** Whether what is too small is being left out. */
  detailed = false;

  /** The spheres holding something the isolation keeps: the communities are not told by the ids it goes by. */
  keptSpheres: ReadonlySet<string> = new Set();

  /** True for a node not drawn: too small to be read. */
  closes(id: string): boolean {
    return this.closedNodes.has(id);
  }

  /** The cluster holding the one looked at, when it is one. */
  holderCluster(): string | null {
    const current = this.levels.levelsNow()?.current;
    if (!current) return null;
    // with an element walked to, its cluster is the one holding what is looked at
    const holder = this.store.region() === null ? current.id : current.parent;
    if (holder === null) return null;
    const own = this.sphereCluster.get(holder);
    if (own !== undefined) return own;
    // the sphere of a whole sub-project is no key of its own: it is a cluster when all it holds is of that one
    const held = new Set(this.levels.seen().flatMap((sphere) => (sphere.parent === holder ? [this.sphereCluster.get(sphere.id) ?? []].flat() : [])));
    return held.size === 1 ? [...held][0] : null;
  }

  /** Leaves out the nodes too small to be read, and draws plain the spheres that then have nothing to show. */
  judgeDetail(shells: ClusterShells, camera: THREE.PerspectiveCamera, height: number, nodes: readonly GraphNode[], lit: ReadonlySet<string> | undefined): void {
    const now = performance.now();
    if (now - this.judgedAt < DETAIL_EVERY_MS && lit === this.judgedLit) return;
    this.judgedAt = now;
    this.judgedLit = lit;
    const wanted = this.detail() && nodes.length >= DETAIL_FROM && !this.store.boxed() && !this.graphs.revealing();
    const regions = this.store.drawn.regions();
    const scope = this.levels.scopeNow();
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
    const current = this.store.region();
    if (wanted && current !== null) for (const id of keptWhole(this.levels.treePaths(), current)) hidden.delete(id);
    if (wanted && current === null && scope && scope.nodes.size <= MAX_KEPT) for (const id of scope.nodes) hidden.delete(id);
    if (scope) for (const node of nodes) if (!scope.nodes.has(node.id) && node.id !== selected) hidden.add(node.id);
    this.detailed = wanted;
    this.showPlain(shells, wanted || scope !== null, folded, hidden, lit, scope);
    if (hidden.size === this.closedNodes.size && [...hidden].every((id) => this.closedNodes.has(id))) return;
    this.closedNodes = hidden;
    this.store.linkRevision.update((revision) => revision + 1);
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
    this.sphereCluster = new Map([...inside].map(([sphere, held]) => [sphere.id, this.store.membership.get(held[0].id) ?? ''] as const));
    const plain = [...inside.keys()].filter((sphere) => !live.has(sphere)
      && (scope ? scope.clusters.has(sphere.id) && sphere.id !== this.store.region() : sphere.depth <= 2 || !folded.has(above(sphere)!)));
    const subs = new Map(plain.filter((sphere) => sphere.depth > 1).map((sphere) => [sphere.id, inside.get(sphere)![0].name] as const));
    if (subs.size !== this.closedSubs.size || [...subs.keys()].some((id) => !this.closedSubs.has(id))) this.closedSubs = subs;
    const named = !this.physics.config().showClusterNames;
    // with a cluster looked at, the closed spheres in front of it would hide what it holds: all of them fade
    shells.showClosed(plain.filter((sphere) => sphere.depth === 1 || scope !== null || named || this.store.subLabels?.shows(sphere.id))
      .map((sphere) => ({ center: sphere.center, radius: sphere.radius, depth: sphere.depth, color: this.closedColor(inside.get(sphere)), faded: !this.fisheye.active && (this.store.region() !== null ? this.sphereCluster.get(sphere.id) !== this.store.region() : lit !== undefined && !lit.has(this.sphereCluster.get(sphere.id) ?? '')) })));
  }

  /** The mix of what a closed sphere holds; under the comparison, how much of it differs. */
  private closedColor(held: readonly { id: string; color: string }[] | undefined): string | undefined {
    const highlight = this.injector.get(HighlightService);
    if (!held || !highlight.divergence()) return mixed(held?.map((one) => one.color));
    return problemColor(partWeight(held.flatMap((one) => highlight.metricWeight(one.id) ?? [])));
  }

  /**
   * The names of the clusters inside the ones being looked at, for the nested spheres. Worked out again only when the
   * spheres or the level change.
   */
  subLabelsOf(): readonly SubLabel[] {
    const solar = this.store.drawn.regions();
    const frontier = this.focus.frontier();
    if (this.subs.solar === solar && this.subs.frontier === frontier && this.subs.closed === this.closedSubs) return this.subs.list;
    const list = subLabels(solar, frontier, this.physics.systemsKind() === 'cluster', (id) => this.store.colors.get(id), this.closedSubs);
    this.subs = { solar, frontier, closed: this.closedSubs, list };
    return list;
  }

  /** Nothing is left out any more: the clusters are not drawn. */
  openAll(shells: ClusterShells): void {
    if (this.closedNodes.size > 0) {
      this.closed = new Set();
      this.closedNodes = new Set();
      this.closedSubs = new Map();
      shells.showClosed([]);
      this.store.linkRevision.update((revision) => revision + 1);
    }
  }

  /** Forgets what was left out. */
  forgetDetail(): void {
    this.closed = new Set();
    this.closedNodes = new Set();
    this.held = { regions: null, nodes: 0, spheres: [], holders: new Map() };
  }
}
