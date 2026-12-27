import { Injectable, computed, inject, signal } from '@angular/core';

import { ancestorIds } from '../../../graph/operations/detail-cut';
import type { GraphNode } from '../../../graph/model/graph-node';
import { type GraphLink, endpointId } from '../../../graph/model/graph.model';
import { projectOf } from '../spheres/sphere-systems';
import { ClusterShellService } from './cluster-shell.service';
import { GraphService } from '../../../graph/services/graph.service';
import { SelectionService } from '../../../scene/services/selection.service';

interface Isolated {
  /** The nodes of the selected cluster or project. */
  inside: ReadonlySet<string>;
  /** Those, and the nodes at the other end of their links. */
  shown: ReadonlySet<string>;
  /** The clusters of any level that hold a node still shown. */
  clusters: ReadonlySet<string>;
  /** The project selected, if it is one. */
  project: string | null;
  /** Whether the nodes at the other end of the links of the selection stay: not for a project, which is shown alone. */
  neighbours: boolean;
}

/**
 * Keeps in view only the selected cluster or project and what it is linked to directly: the other nodes, and the
 * links that do not touch it, are hidden. The placement does not change, so what is hidden comes back where it was.
 */
@Injectable({ providedIn: 'root' })
export class IsolationService {
  private readonly graphs = inject(GraphService);
  private readonly selection = inject(SelectionService);
  private readonly shells = inject(ClusterShellService);

  /** Whether selecting a cluster or a project hides the rest. */
  readonly enabled = signal(true);

  readonly view = computed<Isolated | null>(() => {
    const target = this.selection.current();
    if (!this.enabled() || (target?.kind !== 'cluster' && target?.kind !== 'project')) return null;
    const nodes = this.graphs.nodes();
    const belongs = this.membership(target.kind, target.id);
    const inside = new Set(nodes.filter(belongs).map((node) => node.id));
    if (inside.size === 0) return null;

    const shown = new Set(inside);
    const neighbours = target.kind === 'cluster';
    for (const link of neighbours ? this.graphs.links() : []) {
      if (link.label !== 'relation') continue;
      const source = endpointId(link.source);
      const sink = endpointId(link.target);
      if (inside.has(source) !== inside.has(sink)) shown.add(inside.has(source) ? sink : source);
    }
    const clusters = new Set<string>();
    for (const id of shown) for (const cluster of [id, ...ancestorIds(id)]) clusters.add(cluster);
    return { inside, shown, clusters, project: target.kind === 'project' ? target.id : null, neighbours };
  });

  hides(node: GraphNode): boolean {
    const view = this.view();
    return view !== null && !view.shown.has(node.id);
  }

  /** A link stays when it joins two nodes of the selection, or (for a cluster) is a use between the selection and something else. */
  hidesLink(link: GraphLink): boolean {
    const view = this.view();
    if (!view) return false;
    const source = view.inside.has(endpointId(link.source));
    const sink = view.inside.has(endpointId(link.target));
    return !(source && sink) && !(view.neighbours && link.label === 'relation' && (source || sink));
  }

  /** Whether a cluster of the hierarchy still holds something shown. */
  keepsCluster(id: string): boolean {
    return this.view()?.clusters.has(id) ?? true;
  }

  /** Whether any of these nodes is shown. */
  showsAny(ids: readonly string[]): boolean {
    const view = this.view();
    return view === null || ids.some((id) => view.shown.has(id));
  }

  /** Whether any of these nodes is in the selection itself. */
  touches(ids: readonly string[]): boolean {
    const view = this.view();
    return view === null || ids.some((id) => view.inside.has(id));
  }

  /** The project kept, when the selection is a project. */
  get project(): string | null {
    return this.view()?.project ?? null;
  }

  get active(): boolean {
    return this.view() !== null;
  }

  private membership(kind: 'cluster' | 'project', id: string): (node: GraphNode) => boolean {
    if (kind === 'project') return (node) => projectOf(node) === id;
    const members = this.shells.membersOf(id);
    if (members) return (node) => members.has(node.id);
    return (node) => node.id === id || node.id.startsWith(`${id}.`) || node.id.startsWith(`${id}::`);
  }
}
