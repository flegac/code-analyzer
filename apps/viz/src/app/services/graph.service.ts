import { Injectable, computed, signal } from '@angular/core';
import ForceGraph3D, { type ForceGraph3DInstance } from '3d-force-graph';

import type { GraphNode } from '../core/graph/graph-node';
import type { GraphLink } from '../core/graph/graph.model';

const NAN_REPAIR_RADIUS = 1000;

/** Owns the 3d-force-graph instance and the nodes/links displayed by it. */
@Injectable({ providedIn: 'root' })
export class GraphService {
  private readonly instance = signal<ForceGraph3DInstance | null>(null);
  private nodeById = new Map<string, GraphNode>();

  readonly ready = computed(() => this.instance() !== null);
  readonly nodes = signal<readonly GraphNode[]>([]);
  readonly links = signal<readonly GraphLink[]>([]);
  readonly selected = signal<GraphNode | null>(null);
  /** Ids of the nodes set apart (by the table): the other nodes are dimmed. */
  readonly highlighted = signal<ReadonlySet<string>>(new Set());

  get graph(): ForceGraph3DInstance {
    const graph = this.instance();
    if (!graph) throw new Error('The graph has not been created yet');
    return graph;
  }

  /** Creates the graph inside `container`; returns a function releasing it. */
  create(container: HTMLElement): () => void {
    const graph = new ForceGraph3D(container);

    graph.onEngineTick(() => {
      for (const node of this.nodes()) {
        if (Number.isNaN(node.x)) node.x = NAN_REPAIR_RADIUS * (Math.random() - 0.5);
        if (Number.isNaN(node.y)) node.y = NAN_REPAIR_RADIUS * (Math.random() - 0.5);
        if (Number.isNaN(node.z)) node.z = NAN_REPAIR_RADIUS * (Math.random() - 0.5);
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      graph.width(container.clientWidth).height(container.clientHeight);
    });
    resizeObserver.observe(container);

    this.instance.set(graph);
    return () => {
      resizeObserver.disconnect();
      graph._destructor();
      this.instance.set(null);
    };
  }

  findNode(id: string): GraphNode | undefined {
    return this.nodeById.get(id);
  }

  select(node: GraphNode | null): void {
    this.selected.set(node);
  }

  setData(nodes: GraphNode[], links: GraphLink[]): void {
    this.nodes.set(nodes);
    this.links.set(links);
    this.nodeById = new Map(nodes.map((node) => [node.id, node]));
    this.graph.graphData({ nodes, links } as never);
  }
}
