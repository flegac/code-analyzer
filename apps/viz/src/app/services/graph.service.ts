import { keepTooltipInside } from '../core/render/tooltip-fit';
import { Injectable, computed, inject, signal } from '@angular/core';
import ForceGraph3D, { type ForceGraph3DInstance } from '3d-force-graph';

import type { GraphNode } from '../core/graph/graph-node';
import { type GraphLink, endpointId } from '../core/graph/graph.model';
import { REVEAL_FROM, REVEAL_STEPS, revealCount, revealOrder } from '../core/graph/reveal';
import { ancestorIds } from '../core/graph/detail-cut';

const NAN_REPAIR_RADIUS = 1000;
/** Pause between two steps of a graph appearing piece by piece. */
const REVEAL_DELAY_MS = 160;
/** Ticks of the simulation between two steps: just enough for the new nodes to settle. */
const REVEAL_STEP_TICKS = 24;

/** Owns the 3d-force-graph instance and the nodes/links displayed by it. */
@Injectable({ providedIn: 'root' })
export class GraphService {
  private readonly instance = signal<ForceGraph3DInstance | null>(null);
  private nodeById = new Map<string, GraphNode>();
  private readonly tickHooks = new Set<() => void>();
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private fullTicks = Infinity;

  readonly ready = computed(() => this.instance() !== null);
  readonly nodes = signal<readonly GraphNode[]>([]);
  readonly links = signal<readonly GraphLink[]>([]);
  /** True while a big graph is still appearing: the simulation has not seen all the nodes yet. */
  readonly revealing = signal(false);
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
    // the placement is the layout's job: nodes are not dragged by hand
    graph.enableNodeDrag(false);

    graph.onEngineTick(() => {
      for (const hook of this.tickHooks) hook();
      for (const node of this.nodes()) {
        if (Number.isNaN(node.x)) node.x = NAN_REPAIR_RADIUS * (Math.random() - 0.5);
        if (Number.isNaN(node.y)) node.y = NAN_REPAIR_RADIUS * (Math.random() - 0.5);
        if (Number.isNaN(node.z)) node.z = NAN_REPAIR_RADIUS * (Math.random() - 0.5);
      }
    });

    const stopTooltipFit = keepTooltipInside(container);
    const resizeObserver = new ResizeObserver(() => {
      graph.width(container.clientWidth).height(container.clientHeight);
    });
    resizeObserver.observe(container);

    this.instance.set(graph);
    return () => {
      this.cancelReveal();
      resizeObserver.disconnect();
      stopTooltipFit();
      graph._destructor();
      this.instance.set(null);
    };
  }

  /** Calls `hook` at every tick of the simulation; returns a function removing it. */
  onTick(hook: () => void): () => void {
    this.tickHooks.add(hook);
    return () => this.tickHooks.delete(hook);
  }

  /** Tells the hooks that nodes have been put somewhere without the simulation having ticked. */
  moved(): void {
    for (const hook of this.tickHooks) hook();
  }

  findNode(id: string): GraphNode | undefined {
    return this.nodeById.get(id);
  }

  /** The link selected (see `linkId`): it is drawn highlighted. */
  readonly selectedLink = signal<string | null>(null);

  /** The member (field, operation) of a card that was clicked, when one was: it is what the code panel then shows. */
  readonly selectedMember = signal<string | null>(null);

  select(node: GraphNode | null, member: string | null = null): void {
    if (node) this.selectedLink.set(null);
    this.selected.set(node);
    this.selectedMember.set(member);
  }

  /**
   * Gives the graph its nodes and links. A big graph is handed to the simulation in steps, the outer parts of the
   * hierarchy first, so that it appears at once and fills in; `nodes()` and `links()` hold everything from the start.
   */
  setData(nodes: GraphNode[], links: GraphLink[]): void {
    this.cancelReveal();
    this.nodes.set(nodes);
    this.links.set(links);
    this.nodeById = new Map(nodes.map((node) => [node.id, node]));
    if (nodes.length < REVEAL_FROM) {
      this.graph.graphData({ nodes, links } as never);
      return;
    }
    this.reveal(revealOrder(nodes, (id) => ancestorIds(id).length), links, 0);
  }

  private reveal(order: readonly GraphNode[], links: readonly GraphLink[], step: number): void {
    const graph = this.graph;
    const last = step === REVEAL_STEPS.length - 1;
    const shown = last ? order : order.slice(0, revealCount(order.length, step));
    const ids = new Set(shown.map((node) => node.id));
    const joined = last ? links : links.filter((link) => ids.has(endpointId(link.source)) && ids.has(endpointId(link.target)));

    this.revealing.set(!last);
    // the length the layout asked for is kept for the last step; the first ones only let the new nodes settle
    if (step === 1) this.fullTicks = graph.cooldownTicks();
    if (step >= 1) graph.cooldownTicks(last ? this.fullTicks : REVEAL_STEP_TICKS);
    graph.graphData({ nodes: shown, links: joined } as never);
    if (last) {
      graph.d3ReheatSimulation();
      return;
    }
    this.revealTimer = setTimeout(() => this.reveal(order, links, step + 1), REVEAL_DELAY_MS);
  }

  private cancelReveal(): void {
    if (this.revealTimer !== null) clearTimeout(this.revealTimer);
    this.revealTimer = null;
    this.revealing.set(false);
  }
}
