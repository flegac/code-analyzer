import { Injectable, effect, inject, untracked } from '@angular/core';

import type { ClusterStrategy } from '../core/cluster/cluster-strategy';
import type { GraphNode } from '../core/graph/graph-node';
import { type GraphLink, type GraphModel, endpointId } from '../core/graph/graph.model';
import { type RenderStep, physicsSteps, visualSteps } from '../core/render/config-diff';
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
/** Length of an arrowhead, in node radii. */
const ARROW_LENGTH = 0.9;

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

  private rebuildMeshes(): void {
    this.labels.invalidate();
    this.graphs.graph.nodeThreeObject(
      (node) => new NodeMeshModel(asNode(node), this.visual, this.camera.position).group,
    );
  }

  private tier() {
    return renderTier(this.graphs.nodes().length, this.graphs.links().length);
  }

  /** Where along a link the arrowhead stands: at the surface of the node the link points at. */
  private arrowPosition(link: GraphLink, arrow: number): number {
    const source = this.graphs.findNode(endpointId(link.source));
    const target = this.graphs.findNode(endpointId(link.target));
    if (!source || !target) return 1;
    const distance = Math.hypot(target.x - source.x, target.y - source.y, target.z - source.z);
    if (!Number.isFinite(distance) || distance === 0) return 1;
    return Math.min(1, Math.max(0.5, 1 - ((target.read<number>('radius') ?? 0) + arrow / 2) / distance));
  }

  private styleGraph(): void {
    const { links } = this.visual.config();
    const batched = this.tier().batchedLinks;
    const isShown = (link: GraphLink) =>
      links.width > 0 &&
      links[link.label].isVisible &&
      (links.crossProject.isVisible || !this.visual.isCrossProject(link)) &&
      !this.clusterShells.hidesLink(link);
    this.graphs.graph
      .nodeLabel((node) => this.visual.nodeTooltip(asNode(node)))
      .linkCurvature(0)
      .linkDirectionalParticles(this.tier().particles ? links.particles : 0)
      .linkDirectionalParticleWidth(links.particleWidthMultiplier * links.width)
      .linkDirectionalParticleSpeed(0.01)
      .linkWidth((link) => this.visual.linkWidth(asLink(link)))
      .linkColor((link) => this.visual.linkColor(asLink(link)))
      .linkVisibility((link) => !batched && isShown(asLink(link)))
      .linkOpacity(links.opacity);
    const arrow = links.arrows ? ARROW_LENGTH * this.visual.expectedRadius() : 0;
    this.graphs.graph
      .linkDirectionalArrowLength((link) => (arrow > 0 && asLink(link).label === 'relation' ? arrow : 0))
      .linkDirectionalArrowColor((link) => this.visual.linkColor(asLink(link)))
      .linkDirectionalArrowRelPos((link) => this.arrowPosition(asLink(link), arrow));
    if (batched) this.batchedLinks.show(this.graphs.links().filter(isShown), (link) => this.visual.linkColor(link), links.opacity, arrow);
    else this.batchedLinks.clear();
  }
}
