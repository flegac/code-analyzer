import { Injectable, inject } from '@angular/core';
import chroma from 'chroma-js';

import { endpointId } from '../core/graph/graph.model';
import type { GraphModel } from '../core/graph/graph.model';
import type { NodeKind } from '../core/graph/code-graph';
import { styleOf } from '../core/render/node-style';
import { ClosenessCentrality } from '../core/metrics/closeness-centrality';
import { CycleCounter } from '../core/metrics/cycle-counter';
import type { NodeMetrics } from '../core/metrics/node-metrics';
import { ClusterService } from './cluster.service';
import { FilterService } from './filter.service';
import { GraphService } from './graph.service';
import { VisualService } from './visual.service';

const FALLBACK_COLOR = '#cccccc';

/** Computes the per-node values (metrics, group, radius, color, neighbours) used for rendering. */
@Injectable({ providedIn: 'root' })
export class NodeAttributesService {
  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly clusters = inject(ClusterService);
  private readonly filter = inject(FilterService);

  updateMetrics(relation: GraphModel | null = this.filter.relation()): void {
    if (!relation) return;
    const metrics = this.createMetrics(relation);
    for (const node of this.graphs.nodes()) node.write(metrics.name, metrics.valueOf(node));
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

  /** Shape of every node, and its color unless the colors come from the clusters. */
  updateColor(): void {
    const { types } = this.visual.config();
    const nodes = this.graphs.nodes();
    for (const node of nodes) {
      const style = styleOf(types, node.read<NodeKind>('kind') ?? 'symbol');
      node.write('shape', style.shape);
      if (types.colorBy === 'type') node.write('color', style.color);
    }
    if (types.colorBy === 'type') return;

    const groups = [...new Set(nodes.map((node) => node.read('group')))];
    if (groups.length === 0) return;

    const palette = chroma.scale('Paired').mode('lch').colors(groups.length);
    const colorByGroup = new Map(groups.map((group, index) => [group, palette[index]]));
    for (const node of nodes) node.write('color', colorByGroup.get(node.read('group')) ?? FALLBACK_COLOR);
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
