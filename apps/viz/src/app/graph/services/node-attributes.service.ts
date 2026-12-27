import { paintedWeight } from '../../analysis/operations/highlight';
import { Injectable, inject } from '@angular/core';
import chroma from 'chroma-js';

import { endpointId, type GraphLink, type GraphModel } from '../model/graph.model';
import type { GraphNode } from '../model/graph-node';
import type { NodeKind } from '../model/code-graph';
import { problemColor } from '../../analysis/operations/problem-color';
import { groupFlowColors } from '../../layout/clusters/operations/group-colors';
import { VAULT_COLORS, colorsByValue, satelliteColor } from '../../scene/nodes/attribute-colors';
import { VAULT_ANCHOR_ATTRIBUTE, VAULT_ATTRIBUTE } from '../model/vault';
import { labelPriority, labelled } from '../../scene/labels/label-priority';
import { renderTier } from '../../scene/operations/render-tier';
import { shadeOf, styleKey, styleOf } from '../../scene/nodes/node-style';
import { ClosenessCentrality } from '../../analysis/operations/closeness-centrality';
import { CycleCounter } from '../../analysis/operations/cycle-counter';
import type { NodeMetrics } from '../../analysis/operations/node-metrics';
import { ClusterService } from '../../layout/clusters/services/cluster.service';
import { FilterService } from '../../views/services/filter.service';
import { GraphService } from './graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { ProblemService } from '../../analysis/services/problem.service';
import { VisualService } from '../../views/services/visual.service';

const FALLBACK_COLOR = '#cccccc';
const DIMMED_COLOR = '#2a2d34';
/** The nodes a highlight says nothing about. */
const NOT_MEASURED_COLOR = '#4a4f5a';
const DIM_RATIO = 0.8;

/** Computes the per-node values (metrics, group, radius, color, neighbours) used for rendering. */
@Injectable({ providedIn: 'root' })
export class NodeAttributesService {
  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);
  private readonly filter = inject(FilterService);
  private readonly problems = inject(ProblemService);
  private readonly physics = inject(PhysicsService);

  updateMetrics(relation: GraphModel | null = this.filter.relation()): void {
    if (!relation) return;
    const metrics = this.createMetrics(relation);
    for (const node of this.graphs.nodes()) node.write(metrics.name, metrics.valueOf(node));
  }

  /** In a big graph only the nodes that deserve it get a label: a text sprite for each of thousands would weigh the scene down. */
  updateLabelBudget(): void {
    const nodes = this.graphs.nodes();
    const { labelBudget } = renderTier(nodes.length, this.graphs.links().length);
    const candidates = nodes.map((node) => ({
      node,
      priority: labelPriority(
        node.read<NodeKind>('kind') ?? 'symbol',
        node.readList('relation.in').length + node.readList('relation.out').length,
        node.id.split(/[.:/]+/).length,
      ),
    }));
    const allowed = labelled(candidates, labelBudget);
    for (const candidate of candidates) candidate.node.write('labelled', allowed.has(candidate));
  }

  updateGroup(): void {
    const strategy = this.clusters.groupStrategy();
    for (const node of this.graphs.nodes()) node.write('group', strategy.apply(node));
  }

  updateRadius(): void {
    const { mesh, types } = this.visual.config();
    for (const node of this.graphs.nodes()) {
      const style = styleOf(types, node.read<NodeKind>('kind') ?? 'symbol');
      node.write('radius', this.visual.expectedRadius(node.read<number>(mesh.size) ?? 1) * style.size);
    }
  }

  /** Shape of every node, and its color: from an attribute when one is chosen, else from the type or the cluster. */
  updateColor(): void {
    this.paint();
    this.paintProblems();
    this.dimUnhighlighted();
  }

  /** The nodes the table set apart keep their colour, the others fade into the background. */
  private dimUnhighlighted(): void {
    const highlighted = this.graphs.highlighted();
    if (highlighted.size === 0) return;
    for (const node of this.graphs.nodes()) {
      if (highlighted.has(node.id)) continue;
      node.write('color', chroma.mix(node.read<string>('color') ?? FALLBACK_COLOR, DIMMED_COLOR, DIM_RATIO, 'rgb').hex());
    }
  }

  /** When the colours show the design problems, each node takes the colour of its weight. */
  private paintProblems(): void {
    const enabled = this.problems.enabled();
    for (const node of this.graphs.nodes()) {
      // a card the viewer made of the members of a cluster is as wrong as its members are far from the classes they come from
      const displacement = node.read<number>('displacement');
      node.write('problemColored', enabled && displacement !== null);
      node.write('highlighted', enabled);
      if (!enabled || node.read('test') !== null) continue;
      const weight = paintedWeight(displacement, this.problems.nodeWeight(node.id));
      node.write('color', weight === null ? NOT_MEASURED_COLOR : problemColor(weight));
    }
  }

  private paint(): void {
    this.paintKinds();
    this.paintTests();
  }

  /** The tests have a colour of their own, shaded by kind like the clusters: whatever colours the code, they stand apart. */
  private paintTests(): void {
    const { types, tests } = this.visual.config();
    for (const node of this.graphs.nodes()) {
      if (node.read('test') !== null) node.write('color', shadeOf(tests.color, styleKey(node.read<NodeKind>('kind') ?? 'symbol', types.merge)));
    }
  }

  private paintKinds(): void {
    const { types, mesh } = this.visual.config();
    const nodes = this.graphs.nodes();
    for (const node of nodes) {
      const style = styleOf(types, node.read<NodeKind>('kind') ?? 'symbol');
      node.write('shape', style.shape);
      if (types.colorBy === 'type' || mesh.color !== null) node.write('color', style.color);
    }
    // the tables of a Data Vault take the colour of what they are in it, unless the style says otherwise
    const vaultView = this.physics.config().layout === 'vault' && nodes.some((node) => node.read(VAULT_ATTRIBUTE) !== null);
    const by = mesh.color ?? (vaultView ? VAULT_ATTRIBUTE : null);
    // the clusters take the colour of their place in the flow of the uses, as the labels and spheres around them do
    if (by === 'group' || by === 'cluster') {
      this.paintClusters(nodes, this.graphs.links(), by);
      return;
    }
    if (by === VAULT_ATTRIBUTE) {
      this.paintVault(nodes);
      return;
    }
    if (by !== null) {
      const colors = colorsByValue(nodes.map((node) => node.read(by)), by);
      nodes.forEach((node, index) => node.write('color', colors[index] ?? FALLBACK_COLOR));
      return;
    }
    if (types.colorBy === 'type') return;

    if (nodes.length === 0) return;

    this.paintClusters(nodes, this.graphs.links(), 'group');
  }

  /** The hub or the link a satellite belongs to gives it its colour, a little lighter than its anchor's. */
  private paintVault(nodes: readonly GraphNode[]): void {
    const anchors = new Map<string, string>();
    const byId = new Map<string, string>();
    for (const node of nodes) {
      const kind = node.read<string>(VAULT_ATTRIBUTE);
      if (kind !== 'hub' && kind !== 'link') continue;
      const color = node.read<string>('color') ?? VAULT_COLORS[kind] ?? FALLBACK_COLOR;
      byId.set(node.id, color);
      const cluster = node.read<string>('cluster');
      if (cluster !== null) anchors.set(cluster, VAULT_COLORS[kind] ?? FALLBACK_COLOR);
    }
    for (const node of nodes) {
      const kind = node.read<string>(VAULT_ATTRIBUTE);
      if (kind === null) continue;
      // a satellite follows what it describes, even across layers, where it has no cluster of its own
      const anchorId = node.read<string>(VAULT_ANCHOR_ATTRIBUTE);
      const base = kind === 'satellite'
        ? (anchorId === null ? (anchors.get(node.read<string>('cluster') ?? '') ?? VAULT_COLORS.hub) : (byId.get(anchorId) ?? VAULT_COLORS.hub))
        : (VAULT_COLORS[kind] ?? FALLBACK_COLOR);
      node.write('color', kind === 'satellite' ? satelliteColor(base) : base);
    }
  }

  /** Colours the nodes after their cluster, from the flow of the uses between the clusters. */
  private paintClusters(nodes: readonly GraphNode[], links: readonly GraphLink[], attribute: string): void {
    const { types } = this.visual.config();
    const colors = groupFlowColors(
      nodes.map((node) => ({ id: node.id, group: node.read(attribute) })),
      links
        .filter((link) => link.label === 'relation')
        .map((link) => ({ source: endpointId(link.source), target: endpointId(link.target), weight: link.count ?? 1 })),
    );
    for (const node of nodes) {
      const base = colors.get(node.read(attribute)) ?? FALLBACK_COLOR;
      node.write('color', shadeOf(base, styleKey(node.read<NodeKind>('kind') ?? 'symbol', types.merge)));
    }
  }

  updateNavigation(): void {
    const labels = ['relation', 'hierarchy'] as const;
    for (const node of this.graphs.nodes()) {
      for (const label of labels) {
        node.write(`${label}.in`, []);
        node.write(`${label}.out`, []);
      }
    }
    for (const link of this.graphs.links()) {
      const source = this.graphs.findNode(endpointId(link.source));
      const target = this.graphs.findNode(endpointId(link.target));
      if (!source || !target) continue;
      target.readList(`${link.label}.in`).push(source.id);
      source.readList(`${link.label}.out`).push(target.id);
    }
  }

  private createMetrics(relation: GraphModel): NodeMetrics {
    return this.visual.config().links.metrics === 'cycles'
      ? new CycleCounter(relation.adjacency)
      : new ClosenessCentrality(relation.adjacency);
  }
}
