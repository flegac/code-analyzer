import { Injectable, inject, signal } from '@angular/core';

import { clusterForce } from '../core/forces/cluster-force';
import { Fixers, sphericalConstraint } from '../core/forces/spherical-constraint-force';
import type { GraphLink } from '../core/graph/graph.model';
import { DEFAULT_PHYSICS_CONFIG, LAYOUT_OPTIONS, type PhysicsConfig } from '../core/visual-config';
import { type DeepPartial, deepMerge } from '../core/util/deep-merge';
import { ClusterService } from './cluster.service';
import { GraphService } from './graph.service';
import { VisualService } from './visual.service';

const COOLDOWN_TICKS = 500;
const ATTRACTION_CURVE_POWER = 4;
const SIMULATED_FORCES = ['charge', 'link', 'spherical', 'cluster'] as const;

/** The d3 force API accepts `null` to remove a force but its typings do not say so. */
interface ForceApi {
  d3Force(name: string): { strength(value: unknown): unknown } | undefined;
  d3Force(name: string, force: unknown): unknown;
}

@Injectable({ providedIn: 'root' })
export class PhysicsService {
  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);

  readonly config = signal<PhysicsConfig>(DEFAULT_PHYSICS_CONFIG);
  private suspendedForces = new Map<string, unknown>();

  patch(patch: DeepPartial<PhysicsConfig> | null | undefined): void {
    this.config.update((config) => deepMerge(config, patch));
  }

  /** True once the simulation has cooled down; it is not the user's choice, so it leaves `config` alone. */
  readonly settled = signal(false);

  /** Radii of the spheres nodes are kept on, innermost first; none when the constraint is off. */
  readonly sphereRadii = signal<readonly number[]>([]);

  markStopped(): void {
    this.settled.set(true);
  }

  /** Applies the configuration; `forceRun` simulates even when the user paused physics (new data needs a layout). */
  apply(forceRun = false): void {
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

    if (simulating) {
      this.resumeForces(forces);
      this.configureForces(forces, config);
    } else {
      this.suspendForces(forces);
      this.sphereRadii.set([]);
    }

    for (const node of this.graphs.nodes()) node.fz = config.constraints.planar ? 0 : undefined;

    graph.cooldownTicks(simulating ? COOLDOWN_TICKS : 0);
    if (simulating) graph.d3ReheatSimulation();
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

    forces.d3Force('cluster', clusterForce(() => this.clusters.collapseStrategy()));

    if (config.constraints.spherical) {
      const nodeCount = this.graphs.nodes().length;
      const radius = Math.sqrt(nodeCount) * this.visual.expectedRadius();
      const radii = regularIntervals(config.constraints.sphericalDepth, radius, 2 * radius);
      this.sphereRadii.set(radii);
      forces.d3Force(
        'spherical',
        sphericalConstraint({
          radii,
          power: config.repulsionFactor,
          fixer: Fixers.hard,
          layerOf: (node) => config.constraints.layerOf[node.read<string>('kind') ?? ''] ?? 0,
        }),
      );
    } else {
      forces.d3Force('spherical', null);
      this.sphereRadii.set([]);
    }
  }
}

function regularIntervals(count: number, from: number, to: number): number[] {
  if (count <= 1) return [from];
  const step = (to - from) / (count - 1);
  return Array.from({ length: count }, (_, i) => from + i * step);
}
