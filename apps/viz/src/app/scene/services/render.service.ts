import { Injectable, effect, inject, untracked } from '@angular/core';

import type { ClusterStrategy } from '../../layout/clusters/operations/cluster-strategy';
import type { GraphNode } from '../../graph/model/graph-node';
import { type GraphLink, type GraphModel, endpointId, linkId, linkKey } from '../../graph/model/graph.model';
import { flipsVaultArrow } from '../../graph/model/vault-direction';
import { type RenderStep, physicsSteps, visualSteps } from '../operations/config-diff';
import { NodeMeshModel } from '../nodes/node-mesh';
import { type PhysicsConfig, type VisualConfig, isFlatLayout } from '../../views/model/visual-config';
import { drawOnly } from '../../layout/clusters/operations/detail-level';
import { BatchedLinkService } from './batched-link.service';
import { CameraService } from './camera.service';
import { ClusterService } from '../../layout/clusters/services/cluster.service';
import { GraphService } from '../../graph/services/graph.service';
import { renderTier } from '../operations/render-tier';
import { ClusterStoreService } from '../../layout/clusters/services/cluster-store.service';
import { ClusterDetailService } from '../../layout/clusters/services/cluster-detail.service';
import { ClusterFramesService } from '../../layout/clusters/services/cluster-frames.service';
import { ClusterRelationsService } from '../../layout/clusters/services/cluster-relations.service';
import { LabelService } from './label.service';
import { NodeAttributesService } from '../../graph/services/node-attributes.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { VisualService } from '../../views/services/visual.service';
import { IsolationService } from '../../layout/clusters/services/isolation.service';
import { LinkDirectionService } from './link-direction.service';
import { HighlightService } from '../../analysis/services/highlight.service';
import { PipelineService } from '../../views/services/pipeline.service';
import { ProblemService } from '../../analysis/services/problem.service';
import { problemColor } from '../../analysis/operations/problem-color';
import { DATABASE } from '../../graph/model/domain';
import { ProjectService } from '../../workspace/services/project.service';
import { LayoutCatalogService } from '../../views/services/layout-catalog.service';
import { gatherLines } from '../links/link-gather';
import { layerBoxes } from '../links/link-exits';
import { boxColors } from '../nodes/attribute-colors';
import type { ProjectBlock } from '../../layout/clusters/operations/project-block';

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
/** Size of the disc and the arrowhead of a link, in node radii. */
const ARROW_SIZE = 0.5;
/** From this weight a link counts as in error: drawn thick, and alone even in a batched graph. */
const LINK_IN_ERROR = 0.25;
const MAX_LINKS_IN_ERROR = 400;
/** Width on screen of the links of a big graph, batched. */
const HAIRLINE_PX = 1;
/** How much thicker a link in error is drawn among batched lines. */
const HEAVY_FACTOR = 2.5;
/** The colour of the link selected. */
const SELECTED_LINK_COLOR = '#ffd54a';

@Injectable({ providedIn: 'root' })
export class RenderService {
  private readonly graphs = inject(GraphService);
  private readonly attributes = inject(NodeAttributesService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly clusters = inject(ClusterService);
  private readonly camera = inject(CameraService);
  private readonly batchedLinks = inject(BatchedLinkService);
  private readonly pipeline = inject(PipelineService);
  private readonly labels = inject(LabelService);
  private readonly details = inject(ClusterDetailService);
  private readonly framing = inject(ClusterFramesService);
  private readonly relations = inject(ClusterRelationsService);
  private readonly store = inject(ClusterStoreService);
  private readonly problems = inject(ProblemService);
  private readonly highlight = inject(HighlightService);
  private readonly directions = inject(LinkDirectionService);
  private readonly isolation = inject(IsolationService);
  private readonly projects = inject(ProjectService);
  private readonly layouts = inject(LayoutCatalogService);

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
      this.store.linkRevision();
      this.isolation.view();
      this.layouts.applied();
      // the boxes of a Data Vault's layers say where their links to the annex gather
      this.physics.blocks();
      untracked(() => this.request(new Set<RenderStep>(['links'])));
    });
    effect(() => {
      this.highlight.currentId();
      this.highlight.measured();
      this.problems.report();
      this.directions.revision();
      untracked(() => this.request(new Set<RenderStep>(['colors', 'links'])));
    });
    effect(() => {
      this.graphs.selectedLink();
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

  /** Draws the links again, with the kinds hidden now left out: the layout is not touched. */
  restyleLinks(): void {
    if (this.graphs.ready()) this.styleGraph();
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

  /** How wrong a link is shown to be: by the way it goes among the uses between its clusters, else by the audit. */
  private problemWeight(link: GraphLink): number {
    const source = endpointId(link.source);
    const target = endpointId(link.target);
    if (this.highlight.metric() || !this.problems.judgesWays()) return this.problems.linkWeight(source, target);
    return this.directions.weight(source, target) ?? this.problems.linkWeight(source, target);
  }

  /** Whether the link is the one selected. */
  private isSelected(link: GraphLink): boolean {
    const selected = this.graphs.selectedLink();
    return selected !== null && linkId(link) === selected;
  }

  /** The colour of a link: that of its weight while the design problems are shown, else its own. */
  /** The colours of the boxes of a data model (its schemas), worked out again only when the boxes change. */
  private boxColors: { blocks: readonly ProjectBlock[]; colors: Map<string, string> } | null = null;

  /** The colours of the schemas of a data model in boxes; none in another view. */
  private schemaColors(): ReadonlyMap<string, string> | undefined {
    if (this.physics.config().layout !== 'tables') return undefined;
    const blocks = this.physics.blocks();
    if (blocks.length < 2) return undefined;
    if (this.boxColors?.blocks !== blocks) this.boxColors = { blocks, colors: boxColors(blocks.map((block) => block.id)) };
    return this.boxColors.colors;
  }

  private linkColor(link: GraphLink): string {
    if (this.isSelected(link)) return SELECTED_LINK_COLOR;
    if (!this.problems.coloursLinks() || link.label !== 'relation') return this.visual.linkColor(link, this.physics.config().layout === 'vault', this.schemaColors());
    return problemColor(this.problemWeight(link));
  }

  /** The links in error that stay drawn one by one, thick, even when the rest is batched into hairlines: the heaviest first. */
  private linksInError(candidates: readonly GraphLink[]): Set<string> {
    if (!this.problems.coloursLinks()) return new Set();
    const weighted = candidates
      .filter((link) => link.label === 'relation')
      .map((link) => ({ key: linkKey(endpointId(link.source), endpointId(link.target)), weight: this.problemWeight(link) }))
      .filter((entry) => entry.weight >= LINK_IN_ERROR)
      .sort((a, b) => b.weight - a.weight);
    return new Set(weighted.slice(0, MAX_LINKS_IN_ERROR).map((entry) => entry.key));
  }

  /** A link in error is thicker the heavier it is. */
  private linkWidth(link: GraphLink): number {
    const base = this.visual.linkWidth(link);
    if (this.isSelected(link)) return Math.max(base, 1) * HEAVY_FACTOR;
    if (!this.problems.coloursLinks() || link.label !== 'relation') return base;
    const factor = this.highlight.metric() || !this.problems.judgesWays() ? null : this.directions.widthFactor(endpointId(link.source), endpointId(link.target));
    if (factor !== null) return factor > 1 ? Math.max(base, 1) * factor : base;
    const weight = this.problemWeight(link);
    return weight < LINK_IN_ERROR ? base : Math.max(base, 1) * (1 + 3 * weight);
  }

  private styleGraph(): void {
    const { links } = this.visual.config();
    // the references of a data model start from the rows of their keys, which only the batched lines know
    // the data model views draw cards; their links follow the shape chosen in the settings
    const dataModel = this.projects.domain() === DATABASE || isFlatLayout(this.physics.config().layout) || this.layouts.applied() === 'data-model-code';
    // straight arrows are not routed: they cross from one card to the other without following the axes of the screen.
    // The shape setting is authoritative: a view that can show these settings must also honour them.
    const curved = !links.curve.straight;
    // a Data Vault shows what each table knows: the arrows tell it, moving dots would only muddy the picture
    const vault = dataModel && this.physics.config().layout === 'vault';
    const batched = this.tier().batchedLinks || dataModel;
    const hidden = this.pipeline.hiddenEdgeKinds();
    const isShown = (link: GraphLink) =>
      links.width > 0 &&
      links[link.label].isVisible &&
      !hidden.has(link.kind ?? '') &&
      !this.visual.hidesAcrossProjects(link) &&
      !this.relations.hidesLink(link) &&
      !this.isolation.hidesLink(link) &&
      !this.details.closes(endpointId(link.source)) &&
      !this.details.closes(endpointId(link.target));
    const inError = batched ? this.linksInError(this.graphs.links().filter(isShown)) : new Set<string>();
    const isInError = (link: GraphLink) => inError.has(linkKey(endpointId(link.source), endpointId(link.target)));
    // a vault relation is read from the table that knows to the one known, which is not always the way its key is drawn
    const flipOf = (link: GraphLink): boolean => {
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      return source !== undefined && target !== undefined && flipsVaultArrow(source, target);
    };
    // a data model is not simulated: a link drawn alone would stay where it was first put, so those in error stay batched, thicker
    const drawnAlone = (link: GraphLink) => !batched || (!dataModel && isInError(link));
    // a node left out is not built; once built it is only hidden, building it again being slow
    const isOut = (node: GraphNode) => this.isolation.hides(node) || this.details.closes(node.id);
    drawOnly(this.graphs.nodes(), isOut);
    this.graphs.graph
      .nodeLabel((node) => this.visual.nodeTooltip(asNode(node), this.problems.nodeVerdict(asNode(node).id)))
      .nodeVisibility((node) => asNode(node).meshes != null || !isOut(asNode(node)))
      .linkCurvature(0)
      // no moving dots along the links: the gradient of a link tells which way it runs
      .linkDirectionalParticles(0)
      .linkWidth((link) => this.linkWidth(asLink(link)))
      .linkColor((link) => this.linkColor(asLink(link)))
      .linkVisibility((link) => drawnAlone(asLink(link)) && isShown(asLink(link)))
      .linkOpacity(links.opacity);
    // in a flat view a link to another cluster stops at its border, not at the card inside it
    const clustered = this.physics.config().showClusters && (vault || this.physics.config().layout === 'tables');
    this.batchedLinks.endsAt(clustered ? (source, target) => this.framing.endsOf(source, target) : null);
    // the clusters are in the way of the links that go from one to another: every drawn cluster, sphere or frame, is
    // an area the routed links go round, like a card as big as all the cards it holds
    this.batchedLinks.routeAround(this.framing.obstacles());
    this.batchedLinks.gatherUnder(vault ? gatherLines(this.physics.blocks()) : null);
    // a link from a box to another (a layer of a Data Vault, a schema of a data model) leaves its box across its border;
    // never across the top of a Data Vault's layers, under their titles
    const boxed = vault || (dataModel && this.physics.config().layout === 'tables');
    this.batchedLinks.exitBoxes(boxed ? layerBoxes(this.physics.blocks()) : null, !vault);
    this.batchedLinks.mark(
      this.graphs.links().filter(isShown),
      (link) => this.linkColor(link),
      this.visual.expectedRadius() * ARROW_SIZE,
      links.opacity,
      // routed references bend from the side of a card to the side of another; straight ones stay straight
      curved,
      links.curve,
      flipOf,
    );
    if (batched) {
      const width = dataModel ? links.width : HAIRLINE_PX;
      // the links meet in trees in the views of tables (a data model, a Data Vault) only: in the views of code (structure,
      // data oriented) each link is drawn on its own
      const style = { opacity: links.opacity, width, unit: this.visual.expectedRadius(), curved, heavyWidth: Math.max(width, 1) * HEAVY_FACTOR, curve: links.curve, vault, bundles: dataModel, flat: isFlatLayout(this.physics.config().layout) };
      this.batchedLinks.show(this.graphs.links().filter((link) => isShown(link) && !drawnAlone(link)), (link) => this.linkColor(link), style, (link) => isInError(link) || this.isSelected(link), flipOf);
    }
    else this.batchedLinks.clear();
  }
}
