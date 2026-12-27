import { Injectable, inject } from '@angular/core';

import { type Action, type ActionTarget, type TargetKind, type TargetOf, defineAction } from '../model/action';
import { projectFlatKey } from '../../layout/clusters/operations/flat-clusters';
import { type Walk, walkTree } from '../../layout/clusters/operations/tree-walk';
import { CameraService } from '../../scene/services/camera.service';
import { ClusterFocusService } from '../../layout/clusters/services/cluster-focus.service';
import { ClusterStoreService } from '../../layout/clusters/services/cluster-store.service';
import { ClusterLevelsService } from '../../layout/clusters/services/cluster-levels.service';
import { ClusterNavigationService } from '../../layout/clusters/services/cluster-navigation.service';
import { CodeService } from '../../workspace/services/code.service';
import { DocumentsService } from '../../workspace/services/documents.service';
import { GraphService } from '../../graph/services/graph.service';
import { LayoutService } from './layout.service';
import { IsolationService } from '../../layout/clusters/services/isolation.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { SelectionService } from '../../scene/services/selection.service';

/** Room around a node brought into view, in node radii. */
const NODE_REACH = 8;

/** An action as an interface shows it for one target: its state is read now, so a view that reads it stays up to date. */
export interface ActionView {
  readonly id: string;
  readonly label: string;
  readonly glyph: string;
  readonly hint: string;
  readonly compact: boolean;
  /** Null for an action that does not switch anything. */
  readonly checked: boolean | null;
}

/**
 * Every action of the interface, in one place. Panels, cards and menus list the actions of a target with `actionsFor`
 * and run them with `run`: none of them does the work itself.
 */
@Injectable({ providedIn: 'root' })
export class ActionService {
  private readonly camera = inject(CameraService);
  private readonly levels = inject(ClusterLevelsService);
  private readonly navigation = inject(ClusterNavigationService);
  private readonly store = inject(ClusterStoreService);
  private readonly focus = inject(ClusterFocusService);
  private readonly physics = inject(PhysicsService);
  private readonly graphs = inject(GraphService);
  private readonly documents = inject(DocumentsService);
  private readonly code = inject(CodeService);
  private readonly selection = inject(SelectionService);
  private readonly isolation = inject(IsolationService);
  private readonly layout = inject(LayoutService);

  private readonly catalog: readonly Action[] = [
    defineAction<'node'>({
      id: 'node.focus', kind: 'node', label: 'Focus', glyph: '⤢', hint: 'Bring it into view', compact: true,
      run: ({ id }) => {
        const node = this.graphs.findNode(id);
        if (node) this.camera.fitSphere(node, Math.max((node.read<number>('radius') ?? 1) * NODE_REACH, 20));
      },
    }),
    defineAction<'node'>({
      id: 'node.rotate', kind: 'node', label: 'Rotate', glyph: '◎', hint: 'Rotate around it', compact: true,
      available: () => !this.physics.flatView(),
      run: ({ id }) => {
        const node = this.graphs.findNode(id);
        if (node) this.camera.pivotOn(node);
      },
    }),
    defineAction<'node'>({
      id: 'node.code', kind: 'node', label: 'View code', glyph: '', hint: 'Open its code', compact: true,
      run: () => this.code.view(),
    }),
    defineAction<'node'>({
      id: 'node.details', kind: 'node', label: 'Node', glyph: '', hint: 'Show what is known of it', compact: true,
      available: ({ id }) => this.documents.hasDocument(id),
      run: ({ id }) => this.documents.reveal(id, 'node'),
    }),
    defineAction<'node'>({
      id: 'node.flat-view', kind: 'node', label: 'Flat view', glyph: '▦', hint: 'Lay what the cluster holds flat, with the relations between them', compact: true,
      run: () => this.layout.flatOpen.set(true),
    }),
    defineAction<'node'>({
      id: 'node.parent', kind: 'node', label: 'Parent', glyph: '↑', hint: 'Go to what holds it', compact: true,
      available: (target) => this.selection.parentOf(target) !== null,
      run: (target) => this.go(this.selection.parentOf(target)),
    }),
    defineAction<'node'>({
      id: 'node.previous', kind: 'node', label: 'Prev', glyph: '‹', hint: 'Go to the previous one beside it', compact: true,
      available: (target) => this.selection.sibling(target, -1) !== null,
      run: (target) => this.beside(target, 'previous'),
    }),
    defineAction<'node'>({
      id: 'node.next', kind: 'node', label: 'Next', glyph: '›', hint: 'Go to the next one beside it', compact: true,
      available: (target) => this.selection.sibling(target, 1) !== null,
      run: (target) => this.beside(target, 'next'),
    }),
    defineAction<'node'>({
      id: 'node.unselect', kind: 'node', label: 'Unselect', glyph: '×', hint: 'Unselect it', compact: false,
      run: () => this.graphs.select(null),
    }),

    defineAction<'cluster'>({
      id: 'cluster.focus', kind: 'cluster', label: 'Focus', glyph: '⤢', hint: 'Bring it into view', compact: true,
      run: ({ id }) => this.navigation.fitCluster(id),
    }),
    defineAction<'cluster'>({
      id: 'cluster.rotate', kind: 'cluster', label: 'Rotate', glyph: '◎', hint: 'Rotate around its middle', compact: true,
      available: () => !this.physics.flatView(),
      run: ({ id }) => this.navigation.pivotOnCluster(id),
    }),
    defineAction<'cluster'>({
      id: 'cluster.flat', kind: 'cluster', label: '2D', glyph: '', hint: 'Lay out the clusters inside it in a plane (2D) or in space (3D)', compact: true,
      checked: ({ id }) => this.physics.isFlat(this.store.flatKey(id)),
      run: ({ id }, value) => this.physics.setFlat(this.store.flatKey(id), value ?? !this.physics.isFlat(this.store.flatKey(id))),
    }),
    defineAction<'cluster'>({
      id: 'cluster.flat-view', kind: 'cluster', label: 'Flat view', glyph: '▦', hint: 'Lay what the cluster holds flat, with the relations between them', compact: true,
      run: () => this.layout.flatOpen.set(true),
    }),
    defineAction<'cluster'>({
      id: 'cluster.enter', kind: 'cluster', label: 'Enter', glyph: '⏎', hint: 'Go into it: keep only what is inside and show the clusters inside', compact: true,
      available: ({ id }) => this.focus.childrenOf(id).length > 0,
      run: ({ id }) => this.navigation.openIds([id]),
    }),
    defineAction<'cluster'>({
      id: 'cluster.parent', kind: 'cluster', label: 'Parent', glyph: '↑', hint: 'Go to what holds it', compact: true,
      available: (target) => this.selection.parentOf(target) !== null,
      run: (target) => this.go(this.selection.parentOf(target)),
    }),
    defineAction<'cluster'>({
      id: 'cluster.previous', kind: 'cluster', label: 'Prev', glyph: '‹', hint: 'Go to the previous one beside it', compact: true,
      available: (target) => this.selection.sibling(target, -1) !== null,
      run: (target) => this.beside(target, 'previous'),
    }),
    defineAction<'cluster'>({
      id: 'cluster.next', kind: 'cluster', label: 'Next', glyph: '›', hint: 'Go to the next one beside it', compact: true,
      available: (target) => this.selection.sibling(target, 1) !== null,
      run: (target) => this.beside(target, 'next'),
    }),
    defineAction<'cluster'>({
      id: 'cluster.isolate', kind: 'cluster', label: 'Isolate', glyph: '', hint: 'Hide the rest, but what it is linked to', compact: true,
      checked: () => this.isolation.enabled(),
      run: (_, value) => this.isolation.enabled.set(value ?? !this.isolation.enabled()),
    }),
    defineAction<'cluster'>({
      id: 'cluster.pick', kind: 'cluster', label: 'Pick', glyph: '', hint: 'Pick this cluster', compact: false,
      checked: ({ id }) => this.store.checked().has(id),
      run: ({ id }) => this.store.toggleChecked(id),
    }),
    defineAction<'cluster'>({
      id: 'cluster.unselect', kind: 'cluster', label: 'Unselect', glyph: '×', hint: 'Unselect it', compact: false,
      run: ({ id }) => {
        this.store.clear();
        if (this.store.checked().has(id)) this.store.toggleChecked(id);
      },
    }),

    defineAction<'clusters'>({
      id: 'clusters.focus', kind: 'clusters', label: 'Focus', glyph: '⤢', hint: 'Bring them into view', compact: true,
      run: () => this.navigation.fit(),
    }),
    defineAction<'clusters'>({
      id: 'clusters.enter', kind: 'clusters', label: 'Enter', glyph: '⏎', hint: 'Go into them: keep only what is inside', compact: true,
      run: () => this.navigation.openChecked(),
    }),
    defineAction<'clusters'>({
      id: 'clusters.unselect', kind: 'clusters', label: 'Unselect', glyph: '×', hint: 'Unpick them', compact: false,
      run: () => this.store.uncheckAll(),
    }),

    defineAction<'project'>({
      id: 'project.focus', kind: 'project', label: 'Focus', glyph: '⤢', hint: 'Bring it into view', compact: true,
      run: ({ id }) => {
        const block = this.physics.blocks().find((candidate) => candidate.id === id);
        if (!block) return;
        this.selection.choose({ kind: 'project', id });
        this.camera.faceScreen();
        this.camera.fitBox(block.center, block.width, block.height);
      },
    }),
    defineAction<'project'>({
      id: 'project.rotate', kind: 'project', label: 'Rotate', glyph: '◎', hint: 'Rotate around its middle', compact: true,
      available: () => !this.physics.flatView(),
      run: ({ id }) => {
        const block = this.physics.blocks().find((candidate) => candidate.id === id);
        if (block) this.camera.pivotOn(block.center);
      },
    }),
    defineAction<'project'>({
      id: 'project.parent', kind: 'project', label: 'Parent', glyph: '↑', hint: 'Back to the whole graph', compact: true,
      run: () => {
        this.selection.clearProject();
        this.navigation.showAll();
      },
    }),
    defineAction<'project'>({
      id: 'project.isolate', kind: 'project', label: 'Isolate', glyph: '', hint: 'Hide the rest, but what it is linked to', compact: true,
      checked: () => this.isolation.enabled(),
      run: (_, value) => this.isolation.enabled.set(value ?? !this.isolation.enabled()),
    }),
    defineAction<'project'>({
      id: 'project.flat', kind: 'project', label: '2D', glyph: '', hint: 'Lay out what is inside this project in a plane (2D)', compact: true,
      checked: ({ id }) => this.physics.isFlat(projectFlatKey(id)),
      run: ({ id }, value) => this.physics.setFlat(projectFlatKey(id), value ?? !this.physics.isFlat(projectFlatKey(id))),
    }),
    defineAction<'project'>({
      id: 'project.unselect', kind: 'project', label: 'Unselect', glyph: '×', hint: 'Unselect it', compact: false,
      run: () => this.selection.clearProject(),
    }),
  ];

  /** Selects a target and brings it into view. */
  private go(target: ActionTarget | null): void {
    if (!target) return;
    this.selection.choose(target);
    this.run(`${target.kind}.focus`, target);
  }

  /** Moves the selection, and the view with it, one key press away in the tree of the clusters. */
  walk(walk: Walk, current: ActionTarget | null = this.selection.current()): void {
    const here = current?.kind === 'node' || current?.kind === 'cluster' ? { kind: current.kind, id: current.id } : null;
    const paths = this.levels.treePaths();
    const next = walkTree(paths, here, walk);
    const holder = next?.kind === 'node' ? paths.find((path) => path.at(-1)!.id === next.id)?.at(-2)?.id : undefined;
    // an element is picked where it stands, its cluster staying in view: coming onto it would lose what is beside it
    if (next && holder !== undefined) {
      this.selection.choose(next);
      this.navigation.enter(next.id, holder);
    } else if (next) this.go(next);
    else if (here) {
      this.graphs.select(null);
      this.navigation.showAll();
    }
  }

  /** The buttons go round in the order of the keys and of the drawing; outside the tree of the clusters, as listed. */
  private beside(target: ActionTarget, walk: 'previous' | 'next'): void {
    const known = 'id' in target && this.levels.treePaths().some((path) => path.some((step) => step.id === target.id && step.kind === target.kind));
    if (known) this.walk(walk, target);
    else this.go(this.selection.sibling(target, walk === 'next' ? 1 : -1));
  }

  /** The actions that can be done to a target now. */
  actionsFor(target: ActionTarget): readonly ActionView[] {
    return this.catalog
      .filter((action) => action.kind === target.kind && (action.available?.(target as never) ?? true))
      .map((action) => ({
        id: action.id,
        label: action.label,
        glyph: action.glyph,
        hint: action.hint,
        compact: action.compact,
        checked: action.checked?.(target as never) ?? null,
      }));
  }

  /** Whether a switch is on, for a target. */
  checked(id: string, target: ActionTarget): boolean {
    return this.find(id, target.kind)?.checked?.(target as never) ?? false;
  }

  isAvailable(id: string, target: ActionTarget): boolean {
    const action = this.find(id, target.kind);
    return !!action && (action.available?.(target as never) ?? true);
  }

  /** Does an action; a switch is set to `value`, or turned over when none is given. */
  run(id: string, target: ActionTarget, value?: boolean): void {
    const action = this.find(id, target.kind);
    if (action && (action.available?.(target as never) ?? true)) action.run(target as never, value);
  }

  private find(id: string, kind: TargetKind): Action | undefined {
    return this.catalog.find((action) => action.id === id && action.kind === kind);
  }
}

export type { TargetOf };
