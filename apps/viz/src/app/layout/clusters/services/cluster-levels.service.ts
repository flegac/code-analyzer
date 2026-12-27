import { Injectable, inject, signal } from '@angular/core';
import { type DrawnRegion } from '../spheres/drawn-spheres';
import { type Scope, levelsAround, scopeAround, scopeInside, seenSpheres } from '../operations/level-marks';
import { endpointId } from '../../../graph/model/graph.model';
import { belowCluster, ranksBeside, type TreeStep, walkTree } from '../operations/tree-walk';
import { type Look } from './cluster-fisheye.service';
import { GraphService } from '../../../graph/services/graph.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { ClusterStoreService } from './cluster-store.service';

/** The levels of the clusters as a tree: the sphere looked at, the one holding it, those beside and inside it. */
@Injectable({ providedIn: 'root' })
export class ClusterLevelsService {
  private readonly graphs = inject(GraphService);
  private readonly physics = inject(PhysicsService);
  private readonly store = inject(ClusterStoreService);

  /** What the project frames show: all of them (undefined), none (null) or that of one sub-project. */
  readonly framedProject = signal<string | null | undefined>(undefined);

  private holderOfEntered(): string | null {
    const entered = this.store.entered();
    return entered && this.graphs.selected()?.id === entered.node ? entered.holder : null;
  }

  private seenOf: readonly DrawnRegion[] | null = null;

  private seenNow: readonly DrawnRegion[] = [];

  /** The drawn spheres that are levels of their own. */
  seen(): readonly DrawnRegion[] {
    const regions = this.store.drawn.regions();
    if (regions !== this.seenOf) [this.seenOf, this.seenNow] = [regions, seenSpheres(regions)];
    return this.seenNow;
  }

  /** The sphere of the cluster looked at, with the one around it and those inside; null with no cluster, or with frames. */
  levelsNow() {
    const key = this.store.region() ?? this.holderOfEntered();
    if (key === null || this.store.boxed()) return null;
    const regions = this.seen();
    const direct = levelsAround(regions, key);
    if (direct) return direct;
    // in the communities a cluster of the first level is not keyed as its sphere is: found by one of its nodes
    const parents = new Map(regions.map((sphere) => [sphere.id, sphere] as const));
    const starts = new Set(
      this.graphs.nodes().filter((node) => this.store.membership.get(node.id) === key).map((node) => {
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
  scopeNow(): Scope | null {
    const region = this.store.region();
    const key = region ?? this.holderOfEntered();
    if (key === null || this.store.boxed()) return null;
    const inputs = [key, region === null, this.store.membershipSignature, this.graphs.nodes().length, this.physics.solarClusters()];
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
      const top = this.store.membership.get(node.id);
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

  scopedHolders: ReadonlySet<string> = new Set();

  scopedProject: string | null = null;

  /** The sphere looked at and the one holding it, when its nodes can be moved: they are placed by the layout alone. */
  lookNow(): Look | null {
    if (this.graphs.revealing() || this.graphs.graph.cooldownTicks() > 0) return null;
    const current = this.levelsNow()?.current;
    // with an element walked to, the nodes the holder has of its own are the ones looked at
    if (this.store.region() === null) {
      const holder = this.holderOfEntered();
      const around = current?.id ?? (holder === null ? null : this.outermostOf(holder));
      const first = (): TreeStep | null => walkTree(this.treePaths(), { kind: 'cluster', id: holder! }, 'down');
      return around === null ? null : { current: '', holder: around, ranks: () => this.ranksOf(first()) };
    }
    const region = this.store.region()!;
    return current?.parent == null ? null : { current: current.id, holder: current.parent, ranks: () => this.ranksOf({ kind: 'cluster', id: region }) };
  }

  private ranksOf(step: TreeStep | null): ReadonlyMap<string, number> {
    return step ? ranksBeside(this.treePaths(), step) : new Map();
  }

  /** The sphere around the whole sub-project of a cluster of the first level. */
  private outermostOf(cluster: string): string | null {
    const node = this.graphs.nodes().find((candidate) => this.store.membership.get(candidate.id) === cluster);
    const parents = new Map(this.physics.solarClusters().map((sphere) => [sphere.id, sphere.parent] as const));
    let id = node ? (this.physics.systemOf(node)?.id ?? null) : null;
    while (id !== null && parents.get(id) != null) id = parents.get(id)!;
    return id;
  }

  /**
   * The way down to every node drawn: its cluster of the level looked at, the spheres inside it, the node itself. A
   * node that is in no cluster is left out.
   */
  treePaths(): TreeStep[][] {
    const parents = new Map(this.physics.solarClusters().map((solar) => [solar.id, solar.parent] as const));
    const passed = new Set(this.store.drawn.regions().filter((sphere) => sphere.depth > 0 && !sphere.shown).map((sphere) => sphere.id));
    const elements = this.graphs.nodes().flatMap((node) => {
      const top = this.store.membership.get(node.id);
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
}
