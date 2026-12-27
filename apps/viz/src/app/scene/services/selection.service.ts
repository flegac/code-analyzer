import { Injectable, computed, effect, inject, signal } from '@angular/core';

import type { ActionTarget } from '../../core/actions/action';
import { ancestorIds } from '../../graph/operations/detail-cut';
import { projectOf } from '../../layout/clusters/spheres/sphere-systems';
import { ClusterShellService } from '../../layout/clusters/services/cluster-shell.service';
import { ClusterFocusService } from '../../layout/clusters/services/cluster-focus.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';

/** How many levels above a selection are offered to select instead. */
const LEVELS_UP = 3;

/**
 * What the interface is about: a node, a cluster of any level, a project, or the clusters picked. It is the one
 * answer to "what is selected", for the card over the view, the lists and the menus.
 */
@Injectable({ providedIn: 'root' })
export class SelectionService {
  private readonly graphs = inject(GraphService);
  private readonly shells = inject(ClusterShellService);
  private readonly physics = inject(PhysicsService);
  private readonly focus = inject(ClusterFocusService);

  /** The project selected as a whole. */
  readonly project = signal<string | null>(null);

  readonly current = computed<ActionTarget | null>(() => {
    const node = this.graphs.selected();
    if (node) return { kind: 'node', id: node.id };
    const region = this.shells.region() ?? this.shells.selected();
    if (region !== null) return { kind: 'cluster', id: region };
    const project = this.project();
    if (project !== null) return { kind: 'project', id: project };
    const checked = this.shells.checked();
    if (checked.size === 1) return { kind: 'cluster', id: [...checked][0] };
    return checked.size > 1 ? { kind: 'clusters', ids: [...checked] } : null;
  });

  /** The levels above the selection, outermost first. */
  readonly levelsUp = computed<readonly ActionTarget[]>(() => {
    const current = this.current();
    if (!current || current.kind === 'project' || current.kind === 'clusters') return [];
    const nested = this.physics.systemsKind() === 'hierarchy' ? ancestorIds(current.id).slice(0, LEVELS_UP).reverse() : [];
    const project = this.projectContaining(current);
    return [...(project ? [{ kind: 'project' as const, id: project }] : []), ...nested.map((id) => ({ kind: 'cluster' as const, id }))];
  });

  constructor() {
    effect(() => {
      if (this.graphs.selected() || this.shells.region() !== null) this.project.set(null);
    });
  }

  /** What holds a node or a cluster: the next level up of the hierarchy, then its project. */
  parentOf(target: ActionTarget): ActionTarget | null {
    if (target.kind !== 'node' && target.kind !== 'cluster') return null;
    const hierarchical = target.kind === 'node' || this.physics.systemsKind() === 'hierarchy';
    const [above] = hierarchical ? ancestorIds(target.id) : [];
    if (above !== undefined) return target.kind === 'node' && !this.graphs.findNode(above) ? { kind: 'cluster', id: above } : { kind: target.kind, id: above };
    const project = this.projectContaining(target);
    return project ? { kind: 'project', id: project } : null;
  }

  /** The nodes or clusters next to a target, inside what holds it, biggest first. */
  siblingsOf(target: ActionTarget): readonly ActionTarget[] {
    if (target.kind !== 'node' && target.kind !== 'cluster') return [];
    if (target.kind === 'cluster' && this.physics.systemsKind() !== 'hierarchy') {
      // those of another sub-project are not beside it
      // its id says nothing of where it is: one of its members does
      const home = (key: string): string | null => {
        const member = this.shells.membersOf(key)?.values().next().value;
        const node = member === undefined ? undefined : this.graphs.findNode(member);
        return node ? projectOf(node) : null;
      };
      const own = home(target.id);
      return this.shells.clusters().filter((cluster) => home(cluster.key) === own).map((cluster) => ({ kind: 'cluster' as const, id: cluster.key }));
    }
    const [above] = ancestorIds(target.id);
    const ids = (above === undefined ? this.focus.topLevel() : this.focus.childrenOf(above)).map((child) => child.id);
    const alike = target.kind === 'node' ? ids.filter((id) => this.graphs.findNode(id)) : ids;
    return alike.map((id) => ({ kind: target.kind, id }));
  }

  /** The sibling `step` places after the target, going round. */
  sibling(target: ActionTarget, step: 1 | -1): ActionTarget | null {
    const siblings = this.siblingsOf(target);
    const index = siblings.findIndex((candidate) => 'id' in target && 'id' in candidate && candidate.id === target.id);
    if (index < 0 || siblings.length < 2) return null;
    return siblings[(index + step + siblings.length) % siblings.length];
  }

  /** Makes a target the selection, the camera staying where it is. */
  choose(target: ActionTarget): void {
    if (target.kind === 'node') {
      const node = this.graphs.findNode(target.id);
      if (!node) return;
      this.shells.clear();
      this.graphs.select(node);
    } else if (target.kind === 'cluster') {
      this.shells.mark(target.id);
    } else if (target.kind === 'project') {
      this.graphs.select(null);
      this.shells.clear();
      this.project.set(target.id);
    }
  }

  clearProject(): void {
    this.project.set(null);
  }

  /** Whether the selection is this very cluster. */
  isCluster(id: string): boolean {
    const current = this.current();
    return current?.kind === 'cluster' && current.id === id;
  }

  isProject(id: string): boolean {
    const current = this.current();
    return current?.kind === 'project' && current.id === id;
  }

  /** Whether the selection, a node or a cluster, is inside cluster `id`. */
  isInside(id: string): boolean {
    const current = this.current();
    return (current?.kind === 'node' || current?.kind === 'cluster') && current.id !== id && ancestorIds(current.id).includes(id);
  }

  private projectContaining(target: ActionTarget & { id: string }): string | null {
    const known = new Set(this.physics.blocks().map((block) => block.id));
    if (known.size === 0) return null;
    if (target.kind === 'node') {
      const project = this.graphs.findNode(target.id) ? projectOf(this.graphs.findNode(target.id)!) : null;
      return project !== null && known.has(project) ? project : null;
    }
    const inside = this.graphs.nodes().find((node) => node.id === target.id || node.id.startsWith(`${target.id}.`) || node.id.startsWith(`${target.id}::`));
    const project = inside ? projectOf(inside) : null;
    return project !== null && known.has(project) ? project : null;
  }
}
