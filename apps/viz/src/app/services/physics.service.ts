import { isFlat, withFlat } from '../core/cluster/flat-clusters';
import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';

import { clusterForce } from '../core/forces/cluster-force';
import { renderTier } from '../core/render/render-tier';
import { seedPositions } from '../core/forces/seed-positions';
import { Fixers, sphericalConstraint } from '../core/forces/spherical-constraint-force';
import { type SolarCluster, type SolarSystem, solarSystem } from '../core/projects/solar-system';
import { layerOfNode } from '../core/layout/layer';
import { clusterSystems } from '../core/projects/cluster-systems';
import { type SphereSystem, type SystemOptions, type SystemsKind, buildSystems, countSystems, projectOf, systemLookup } from '../core/projects/sphere-systems';
import { endpointId } from '../core/graph/graph.model';
import type { GraphNode } from '../core/graph/graph-node';
import type { GraphLink } from '../core/graph/graph.model';
import { DEFAULT_PHYSICS_CONFIG, LAYOUT_OPTIONS, type PhysicsConfig, isFlatLayout } from '../core/visual-config';
import { type DeepPartial, deepMerge } from '../core/util/deep-merge';
import { coneTree } from '../core/layout/cone-tree';
import { layerTree } from '../core/layout/layer-tree';
import type { Placement } from '../core/layout/placement';
import type { LanguageBox, ProjectBlock } from '../core/cluster/project-block';
import { ClusterService } from './cluster.service';
import { GraphService } from './graph.service';
import { PlacementService } from './placement.service';
import { VisualService } from './visual.service';

/** Room between the spheres of two sub-projects, in node radii. */
const PROJECT_GAP = 12;
/** Share of the usual simulation length kept when the nodes start on their spheres. */
const SEEDED_COOLDOWN_SHARE = 0.5;
/** Share of the ticks left to a graph whose nodes stand where they stood when it was last shown: a few, to settle it. */
const KEPT_COOLDOWN_SHARE = 0.1;

/** Cheap fingerprint of the node ids, to tell a graph that changed from one applied again. */
function hashOf(ids: readonly string[]): number {
  let hash = 2166136261;
  for (const id of ids) {
    for (let i = 0; i < id.length; i++) hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
    hash = Math.imul(hash ^ 31, 16777619);
  }
  return hash >>> 0;
}
const ATTRACTION_CURVE_POWER = 4;
const SIMULATED_FORCES = ['charge', 'link', 'spherical', 'cluster'] as const;

/** The d3 force API accepts `null` to remove a force but its typings do not say so. */
interface ForceApi {
  d3Force(name: string): { strength(value: unknown): unknown } | undefined;
  d3Force(name: string, force: unknown): unknown;
}

@Injectable({ providedIn: 'root' })
export class PhysicsService {
  private solarMemo: { signature: string; solar: SolarSystem } | null = null;

  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);
  private readonly placements = inject(PlacementService);

  readonly config = signal<PhysicsConfig>(DEFAULT_PHYSICS_CONFIG);
  /** Whether the view lies in one plane: the cards of a data model, as they are or as a Data Vault. */
  readonly flatView = computed(() => isFlatLayout(this.config().layout));
  private suspendedForces = new Map<string, unknown>();
  private removedCenter: unknown = null;
  /** True when the last layout put new nodes on their spheres. */
  private seeded = false;
  /** The nodes stand where they stood when the project was last shown (see `fromKeptPositions`). */
  private kept = false;
  private lookup: (node: GraphNode) => SphereSystem | undefined = () => undefined;
  /** Numbers the layouts asked for: a placement worked out for an older one is dropped. */
  private ticket = 0;
  private landing: Promise<void> = Promise.resolve();

  patch(patch: DeepPartial<PhysicsConfig> | null | undefined): void {
    this.config.update((config) => deepMerge(config, patch));
  }

  /** Whether the sub-clusters of a cluster, or of a project box (`projectFlatKey`), are laid out in a plane. */
  isFlat(key: string): boolean {
    const { constraints } = this.config();
    return isFlat(constraints.flatOverrides, key, constraints.flatClusters);
  }

  setFlat(key: string, flat: boolean): void {
    this.patch({ constraints: { flatOverrides: withFlat(this.config().constraints.flatOverrides, key, flat) } });
  }

  /** The spheres a node is kept on, undefined when it is not kept on any. */
  systemOf(node: GraphNode): SphereSystem | undefined {
    return this.sphereSystems().length > 0 ? this.lookup(node) : undefined;
  }

  private tier() {
    return renderTier(this.graphs.nodes().length, this.graphs.links().length);
  }

  /** True once the simulation has cooled down; it is not the user's choice, so it leaves `config` alone. */
  readonly settled = signal(false);

  /** The spheres nodes are kept on, one system per sub-project; none when the constraint is off. */
  readonly sphereSystems = signal<readonly SphereSystem[]>([]);
  /** What the systems are: `auto` has chosen, and a graph with nothing to tell apart is `whole`. */
  readonly systemsKind = signal<SystemsKind>('whole');
  /** The nested spheres of the hierarchy, outermost first, when the spheres are laid out as a solar system. */
  readonly solarClusters = signal<readonly SolarCluster[]>([]);
  /** The sub-projects laid out as blocks, none unless there are several. */
  readonly blocks = signal<readonly ProjectBlock[]>([]);
  /** The boxes of the languages around their blocks, when they stand in silos. */
  readonly languageBoxes = signal<readonly LanguageBox[]>([]);

  /** A placement improved after it was drawn: the nodes go where it now puts them, nothing else changes. */
  private readonly refinedPlacement = effect(() => {
    if (this.placements.refined() === 0) return;
    untracked(() => {
      const layout = this.config().layout;
      if (layout === 'tables' || layout === 'vault') this.apply();
    });
  });

  /** The next layout starts from where the nodes stood when the project was last shown: it only settles them. */
  fromKeptPositions(): void {
    this.kept = true;
  }

  markStopped(): void {
    this.settled.set(true);
  }

  /** Applies the configuration; `forceRun` simulates even when the user paused physics (new data needs a layout). */
  apply(forceRun = false): void {
    const ticket = ++this.ticket;
    // only the first layout after the positions were restored is a short one
    const kept = this.kept;
    this.kept = false;
    this.landing = Promise.resolve();
    const graph = this.graphs.graph;
    const forces = graph as unknown as ForceApi;
    const config = this.config();
    const simulating = config.isActive || forceRun;
    this.settled.set(!simulating);

    graph.d3VelocityDecay(config.friction);

    const dagMode = LAYOUT_OPTIONS.find((option) => option.value === config.layout)?.dagMode ?? null;
    graph
      // null switches the hierarchical layout off, which the typings do not say
      .dagMode(dagMode as never)
      .dagLevelDistance(config.levelDistance)
      // a hierarchical layout of a graph with cycles still draws, the back links just ignore the levels
      .onDagError(() => undefined);

    // on spheres, the places come from the layout alone: nothing is simulated, so nothing moves by itself
    if (config.layout === 'structure' || config.layout === 'tables' || config.layout === 'vault') {
      this.placeTree(forces, config, ticket);
      return;
    }
    const placement = config.constraints.spherical && dagMode === null ? this.placements.placement(config) : null;
    if (placement instanceof Promise) {
      this.whenPlaced(forces, placement, ticket);
      return;
    }
    this.blocks.set(placement?.blocks ?? []);
    this.languageBoxes.set(placement?.languageBoxes ?? []);
    if (placement) {
      this.place(forces, placement);
      return;
    }

    if (simulating) {
      this.resumeForces(forces);
      this.configureForces(forces, config);
    } else {
      this.suspendForces(forces);
      this.sphereSystems.set([]);
    }

    for (const node of this.graphs.nodes()) node.fz = config.constraints.planar ? 0 : undefined;

    // nodes laid out on their spheres beforehand only need a short refinement
    const ticks = this.tier().cooldownTicks * (kept ? KEPT_COOLDOWN_SHARE : this.seeded ? SEEDED_COOLDOWN_SHARE : 1);
    this.seeded = false;
    graph.cooldownTicks(simulating ? Math.ceil(ticks) : 0);
    if (simulating) graph.d3ReheatSimulation();
  }

  /** Settles once the last layout asked for is drawn, the placement having been worked out. */
  landed(): Promise<void> {
    return this.landing;
  }

  /** Draws the placement being worked out once it comes, unless another layout was asked for meanwhile. */
  private whenPlaced(forces: ForceApi, pending: Promise<Placement | null>, ticket: number, then?: (placement: Placement) => void): void {
    this.suspendForces(forces);
    this.settled.set(false);
    this.landing = pending.then(
      (placement) => {
        if (ticket !== this.ticket || !placement) return;
        this.blocks.set(placement.blocks);
        this.languageBoxes.set(placement.languageBoxes);
        this.place(forces, placement);
        then?.(placement);
      },
      (error: unknown) => console.error('The layout could not be worked out', error),
    );
  }

  /** Puts every node where the layout says, and leaves the simulation off. */
  private place(forces: ForceApi, placement: Placement): void {
    this.suspendForces(forces);
    this.centerNodes(forces, false);
    this.sphereSystems.set(placement.systems);
    this.systemsKind.set(placement.kind);
    this.solarClusters.set(placement.solarClusters);
    this.lookup = (node) => placement.systemOf(node.id);

    for (const node of this.graphs.nodes()) {
      const at = placement.positionOf(node.id);
      if (!at) continue;
      node.x = at.x;
      node.y = at.y;
      node.z = at.z;
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
      node.fz = undefined;
      node.placed = true;
      const block = placement.blockOf(node.id);
      node.write('block', block ?? null);
      node.write('spansBlocks', block === null);
    }
    this.graphs.graph.cooldownTicks(0);
    this.settled.set(true);
    this.graphs.moved();
  }

  /** Hangs the folders, files and types of the graph from the top, in space or (2D) in a plane, the brothers in the order of their uses: nothing is simulated, the places come from the structure alone. */
  private placeTree(forces: ForceApi, config: PhysicsConfig, ticket: number): void {
    const tree = config.layout === 'tables' || config.layout === 'vault' ? undefined : config.constraints.flatClusters ? 'layer' : 'cone';
    const placement = this.placements.placement(config, tree);
    if (placement instanceof Promise) {
      this.whenPlaced(forces, placement, ticket, ({ blocks }) => {
        if (blocks.length === 0) this.graphs.graph.zoomToFit(0, 20);
      });
      return;
    }
    if (placement) {
      this.blocks.set(placement.blocks);
      this.languageBoxes.set(placement.languageBoxes);
      this.place(forces, placement);
      if (placement.blocks.length === 0) this.graphs.graph.zoomToFit(0, 20);
      return;
    }
    this.suspendForces(forces);
    this.centerNodes(forces, false);
    this.blocks.set([]);
    this.languageBoxes.set([]);
    this.sphereSystems.set([]);
    this.solarClusters.set([]);
    const unit = this.visual.layoutUnit();
    const uses = this.graphs.links().filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
    const ids = this.graphs.nodes().map((node) => node.id);
    const places = this.config().constraints.flatClusters
      ? layerTree(ids, uses, { levelGap: unit * 70, leaf: unit * 12, row: unit * 10 })
      : coneTree(ids, uses, { levelGap: unit * 40, leaf: unit * 6, row: unit * 8, slope: 0.3 });
    for (const node of this.graphs.nodes()) {
      const at = places.get(node.id);
      if (!at) continue;
      Object.assign(node, { x: at.x, y: at.y, z: at.z, vx: 0, vy: 0, vz: 0, fz: undefined, placed: true });
    }
    this.graphs.graph.cooldownTicks(0);
    this.settled.set(true);
    this.graphs.moved();
    this.graphs.graph.zoomToFit(0, 20);
  }

  private suspendForces(forces: ForceApi): void {
    for (const name of SIMULATED_FORCES) {
      const force = forces.d3Force(name);
      if (force && (name === 'charge' || name === 'link')) this.suspendedForces.set(name, force);
      forces.d3Force(name, null);
    }
  }

  private resumeForces(forces: ForceApi): void {
    for (const [name, force] of this.suspendedForces) forces.d3Force(name, force);
    this.suspendedForces.clear();
  }

  private configureForces(forces: ForceApi, config: PhysicsConfig): void {
    forces.d3Force('charge')?.strength(-Math.pow(10, 5 * config.repulsionFactor));

    const attraction = Math.pow(config.attractionFactor, ATTRACTION_CURVE_POWER);
    const { relationStrengthFactor } = config.link;
    forces.d3Force('link')?.strength((link: GraphLink) => {
      const share = link.label === 'relation' ? relationStrengthFactor : 1 - relationStrengthFactor;
      return share * attraction;
    });

    forces.d3Force('cluster', this.tier().clusterForce ? clusterForce(() => this.clusters.collapseStrategy()) : null);

    if (config.constraints.spherical) {
      const nodes = this.graphs.nodes();
      const unit = this.visual.layoutUnit();
      const { sphericalDepth } = config.constraints;
      const gap = PROJECT_GAP * unit * config.constraints.clusterSpacing;
      const spacing = config.constraints.nodeSpacing;
      const flat = config.constraints.flatClusters;

      const usage = this.graphs.links().filter((link) => link.label === 'relation').map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 }));
      const requested = config.constraints.systems;
      let by: SystemsKind = requested === 'auto' ? 'hierarchy' : requested;

      let keyOf: (node: GraphNode) => string | null = () => null;
      let counts = new Map<string | null, number>([[null, nodes.length]]);
      let arrangement: SystemOptions['arrangement'] = 'ring';
      let systems: SphereSystem[] | null = null;
      this.solarClusters.set([]);
      if (by === 'hierarchy') {
        const ids = nodes.map((node) => node.id);
        const signature = `${ids.length}|${hashOf(ids)}|${usage.length}|${sphericalDepth}|${unit}|${gap}|${spacing}|${config.clusterMinSize}|${flat}|${JSON.stringify(config.constraints.flatOverrides)}`;
        if (this.solarMemo?.signature !== signature) {
          this.solarMemo = { signature, solar: solarSystem(ids, usage, { depth: sphericalDepth, unit, gap, spacing, minSize: config.clusterMinSize, flat, flatOverrides: config.constraints.flatOverrides }) };
        }
        const { solar } = this.solarMemo;
        if (solar.systems.length >= 2) {
          systems = solar.systems;
          keyOf = (node) => solar.clusterOf.get(node.id) ?? null;
          this.solarClusters.set(solar.clusters);
        } else {
          by = 'whole';
        }
      } else if (by === 'project') {
        keyOf = projectOf;
        counts = countSystems(nodes, projectOf);
      } else if (by === 'cluster') {
        const clusters = clusterSystems(nodes, usage, config.clusterMinSize);
        // a single cluster is no reason to cut the graph up
        if ([...clusters.counts.keys()].filter((key) => key !== null).length >= 2) {
          keyOf = clusters.keyOf;
          counts = clusters.counts;
          arrangement = { weights: clusters.weights, flow: clusters.flow };
        } else {
          by = 'whole';
        }
      }

      systems ??= buildSystems(counts, { depth: sphericalDepth, unit, gap, spacing, arrangement, flat: by === 'project' || flat });
      this.sphereSystems.set(systems);
      this.systemsKind.set(systems.length > 1 ? by : 'whole');
      this.centerNodes(forces, systems.length === 1);
      this.lookup = systemLookup(systems, keyOf);
      const systemOf = this.lookup;
      const layerOf = (node: GraphNode) => layerOfNode(config.constraints.layerOf, node);
      const fresh = nodes.filter((node) => !node.placed);
      if (fresh.length > 0) {
        seedPositions(fresh, (node) => systemOf(node) ?? systems[0], layerOf);
        for (const node of fresh) node.placed = true;
        this.seeded = true;
      }
      forces.d3Force(
        'spherical',
        sphericalConstraint({
          systemOf: (node) => systemOf(node) ?? systems[0],
          power: config.repulsionFactor,
          fixer: Fixers.hard,
          layerOf,
        }),
      );
    } else {
      forces.d3Force('spherical', null);
      this.sphereSystems.set([]);
      this.solarClusters.set([]);
      this.centerNodes(forces, true);
    }
  }

  /** The centring force drags every node by the mean of all of them, which would slide the nodes off the spheres of side-by-side sub-projects. */
  private centerNodes(forces: ForceApi, on: boolean): void {
    if (on && this.removedCenter) {
      forces.d3Force('center', this.removedCenter);
      this.removedCenter = null;
    } else if (!on && !this.removedCenter) {
      this.removedCenter = forces.d3Force('center') ?? null;
      if (this.removedCenter) forces.d3Force('center', null);
    }
  }
}
