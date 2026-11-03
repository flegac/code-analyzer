import { Injectable, effect, inject, untracked } from '@angular/core';

import type { ClusterStrategy } from '../core/cluster/cluster-strategy';
import type { GraphNode } from '../core/graph/graph-node';
import { type GraphLink, type GraphModel, endpointId, linkKey } from '../core/graph/graph.model';
import { type RenderStep, physicsSteps, visualSteps } from '../core/render/config-diff';
import { envelopeIds } from '../core/render/envelope';
import { NodeMeshModel } from '../core/render/node-mesh';
import type { PhysicsConfig, VisualConfig } from '../core/visual-config';
import { BatchedLinkService } from './batched-link.service';
import { CameraService } from './camera.service';
import { ClusterService } from './cluster.service';
import { GraphService } from './graph.service';
import { renderTier } from '../core/render/render-tier';
import { ClusterShellService } from './cluster-shell.service';
import { LabelService } from './label.service';
import { NodeAttributesService } from './node-attributes.service';
import { PhysicsService } from './physics.service';
import { VisualService } from './visual.service';
import { ProblemService } from './problem.service';
import { problemColor } from '../core/problems/problem-color';

const asNode = (node: object) => node as GraphNode;
const asLink = (link: object) => link as GraphLink;

/** Delays before a batch of changes is drawn; rebuilding every mesh is dear, so it waits a little longer. */
const FRAME_DELAY_MS = 16;
const MESH_DELAY_MS = 120;

interface Snapshot {
  visual: VisualConfig;
  physics: PhysicsConfig;
  group: ClusterStrategy;
  collapse: ClusterStrategy;
}

/**
 * Keeps the 3D scene in line with the configuration. Panels only change the configuration; this
 * service finds out what that implies (restyle the links, recolour, resize, rebuild the meshes,
 * restart the simulation) and does the least needed, once per batch of changes.
 */
/** Size of a particle, in node radii. */
const PARTICLE_SIZE = 0.35;
/** From this weight a link counts as in error: drawn thick, and alone even in a batched graph. */
const LINK_IN_ERROR = 0.25;
const MAX_LINKS_IN_ERROR = 400;

@Injectable({ providedIn: 'root' })
export class RenderService {
  private readonly graphs = inject(GraphService);
  private readonly attributes = inject(NodeAttributesService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly clusters = inject(ClusterService);
  private readonly camera = inject(CameraService);
  private readonly batchedLinks = inject(BatchedLinkService);
  private readonly labels = inject(LabelService);
  private readonly clusterShells = inject(ClusterShellService);
  private readonly problems = inject(ProblemService);

  /** The folders and files drawn as the envelope of their content: no node, and no link down to what they hold. */
  private envelopes: ReadonlySet<string> = new Set();
  private snapshot: Snapshot | null = null;
  private pending = new Set<RenderStep>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      const next: Snapshot = {
        visual: this.visual.config(),
        physics: this.physics.config(),
        group: this.clusters.groupStrategy(),
        collapse: this.clusters.collapseStrategy(),
      };
      untracked(() => this.onChange(next));
    });
    effect(() => {
      this.clusterShells.linkRevision();
      untracked(() => this.request(new Set<RenderStep>(['links'])));
    });
    effect(() => {
      this.problems.enabled();
      this.problems.report();
      untracked(() => this.request(new Set<RenderStep>(['colors', 'links'])));
    });
    effect(() => {
      const clusters = this.physics.solarClusters();
      const nodes = this.graphs.nodes();
      untracked(() => this.markEnvelopes(clusters.map((cluster) => cluster.id), nodes));
    });
    effect(() => {
      this.graphs.highlighted();
      untracked(() => this.request(new Set<RenderStep>(['colors'])));
    });
  }

  /** Takes the current configuration as already drawn: the next change is compared with it. */
  baseline(): void {
    this.snapshot = untracked(() => ({
      visual: this.visual.config(),
      physics: this.physics.config(),
      group: this.clusters.groupStrategy(),
      collapse: this.clusters.collapseStrategy(),
    }));
    this.cancel();
  }

  /** Draws a freshly built graph from scratch. */
  refresh(relation: GraphModel): void {
    this.cancel();
    this.attributes.updateMetrics(relation);
    this.attributes.updateNavigation();
    this.apply(new Set<RenderStep>(['colors', 'sizes', 'meshes', 'links']));
  }

  /** Runs the simulation, even if the user paused physics. */
  simulate(): void {
    this.physics.apply(true);
  }

  private onChange(next: Snapshot): void {
    const previous = this.snapshot;
    this.snapshot = next;
    if (!previous) return;

    const steps = new Set<RenderStep>([
      ...visualSteps(previous.visual, next.visual),
      ...physicsSteps(previous.physics, next.physics),
    ]);
    if (previous.group !== next.group) {
      steps.add('colors');
      // clusters with spheres of their own are laid out from the groups
      if (next.physics.constraints.systems !== 'whole' && next.physics.constraints.systems !== 'project') steps.add('physics');
    }
    if (previous.collapse !== next.collapse) steps.add('physics');
    this.request(steps);
  }

  private request(steps: ReadonlySet<RenderStep>): void {
    if (steps.size === 0) return;
    for (const step of steps) this.pending.add(step);
    const delay = this.pending.has('meshes') ? MESH_DELAY_MS : FRAME_DELAY_MS;
    this.timer ??= setTimeout(() => this.flush(), delay);
  }

  private cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = new Set();
  }

  private flush(): void {
    const steps = this.pending;
    this.cancel();
    if (this.graphs.ready()) this.apply(steps);
  }

  private apply(steps: ReadonlySet<RenderStep>): void {
    if (steps.has('metrics')) this.attributes.updateMetrics();
    if (steps.has('colors') || steps.has('meshes')) {
      this.attributes.updateGroup();
      this.attributes.updateColor();
    }
    if (steps.has('sizes')) this.attributes.updateRadius();

    if (steps.has('meshes')) {
      this.attributes.updateLabelBudget();
      this.rebuildMeshes();
    } else {
      for (const node of this.graphs.nodes()) {
        if (steps.has('colors')) node.meshes?.recolor(node.read<string>('color') ?? '#ffffff');
        if (steps.has('sizes')) node.meshes?.resize(node.read<number>('radius') ?? 1);
      }
    }

    if (steps.has('sizes')) this.labels.invalidate();
    if (steps.has('links') || steps.has('meshes')) this.styleGraph();
    if (steps.has('physics')) this.physics.apply();
  }

  /** Folders and files that are a cluster of their own become its envelope; the meshes are redrawn when that changes. */
  private markEnvelopes(clusterIds: readonly string[], nodes: readonly GraphNode[]): void {
    const next = envelopeIds(clusterIds, nodes.map((node) => ({ id: node.id, kind: node.read<string>('kind') })));
    const changed = next.size !== this.envelopes.size || [...next].some((id) => !this.envelopes.has(id));
    const stale = nodes.some((node) => (node.read('envelope') === true) !== next.has(node.id));
    this.envelopes = next;
    if (!changed && !stale) return;
    for (const node of nodes) node.write('envelope', next.has(node.id));
    this.request(new Set<RenderStep>(['meshes', 'links']));
  }

  private rebuildMeshes(): void {
    this.labels.invalidate();
    this.graphs.graph.nodeThreeObject(
      (node) => new NodeMeshModel(asNode(node), this.visual, this.camera.position).group,
    );
  }

  private tier() {
    return renderTier(this.graphs.nodes().length, this.graphs.links().length);
  }

  /** The colour of a link: that of its weight while the design problems are shown, else its own. */
  private linkColor(link: GraphLink): string {
    if (!this.problems.enabled() || link.label !== 'relation') return this.visual.linkColor(link);
    return problemColor(this.problems.linkWeight(endpointId(link.source), endpointId(link.target)));
  }

  /** The links in error that stay drawn one by one, thick, even when the rest is batched into hairlines: the heaviest first. */
  private linksInError(candidates: readonly GraphLink[]): Set<string> {
    if (!this.problems.enabled()) return new Set();
    const weighted = candidates
      .filter((link) => link.label === 'relation')
      .map((link) => ({ key: linkKey(endpointId(link.source), endpointId(link.target)), weight: this.problems.linkWeight(endpointId(link.source), endpointId(link.target)) }))
      .filter((entry) => entry.weight >= LINK_IN_ERROR)
      .sort((a, b) => b.weight - a.weight);
    return new Set(weighted.slice(0, MAX_LINKS_IN_ERROR).map((entry) => entry.key));
  }

  /** A link in error is thicker the heavier it is. */
  private linkWidth(link: GraphLink): number {
    const base = this.visual.linkWidth(link);
    if (!this.problems.enabled() || link.label !== 'relation') return base;
    const weight = this.problems.linkWeight(endpointId(link.source), endpointId(link.target));
    return weight < LINK_IN_ERROR ? base : Math.max(base, 1) * (1 + 3 * weight);
  }

  private styleGraph(): void {
    const { links } = this.visual.config();
    const batched = this.tier().batchedLinks;
    const isShown = (link: GraphLink) =>
      links.width > 0 &&
      links[link.label].isVisible &&
      (links.crossProject.isVisible || !this.visual.isCrossProject(link)) &&
      !this.clusterShells.hidesLink(link) &&
      !(link.label === 'hierarchy' && this.envelopes.has(endpointId(link.source)));
    const inError = batched ? this.linksInError(this.graphs.links().filter(isShown)) : new Set<string>();
    const drawnAlone = (link: GraphLink) => !batched || inError.has(linkKey(endpointId(link.source), endpointId(link.target)));
    this.graphs.graph
      .nodeLabel((node) => this.visual.nodeTooltip(asNode(node), this.problems.nodeVerdict(asNode(node).id)))
      .linkCurvature(0)
      .linkDirectionalParticles((link) => (!batched && asLink(link).label === 'relation' ? links.particles : 0))
      .linkDirectionalParticleWidth(this.visual.expectedRadius() * PARTICLE_SIZE)
      .linkDirectionalParticleColor((link) => this.linkColor(asLink(link)))
      .linkDirectionalParticleSpeed(0.006)
      .linkWidth((link) => this.linkWidth(asLink(link)))
      .linkColor((link) => this.linkColor(asLink(link)))
      .linkVisibility((link) => drawnAlone(asLink(link)) && isShown(asLink(link)))
      .linkOpacity(links.opacity);
    if (batched) this.batchedLinks.show(this.graphs.links().filter((link) => isShown(link) && !drawnAlone(link)), (link) => this.linkColor(link), links.opacity, links.particles);
    else this.batchedLinks.clear();
  }
}
