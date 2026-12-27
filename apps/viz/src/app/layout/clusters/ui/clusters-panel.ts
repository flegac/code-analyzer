import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';

import { ancestorIds } from '../../../graph/operations/detail-cut';
import { shortName } from '../operations/cluster-bounds';
import { type ActionTarget } from '../../../shell/model/action';
import { ActionService } from '../../../shell/services/actions.service';
import { ContextMenuService } from '../../../shell/services/context-menu.service';
import { SelectionService } from '../../../scene/services/selection.service';
import { ClusterFocusService } from '../services/cluster-focus.service';
import { ClusterStoreService } from '../services/cluster-store.service';
import { ClusterService } from '../services/cluster.service';
import { PhysicsService } from '../../placement/services/physics.service';
import { PipelineService } from '../../../views/services/pipeline.service';
import { ClusterNavigationService } from '../services/cluster-navigation.service';

interface ClusterRow {
  id: string;
  label: string;
  size: number;
  depth: number;
  hasChildren: boolean;
  expanded: boolean;
}

/**
 * Over the graph: the clusters of the level being looked at, to pick (several at once), go to and open. Opening some
 * narrows the graph to what is inside them and lists the clusters inside; the path above gets back out.
 */
@Component({
  selector: 'cv-clusters-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    h4 {
      margin: 8px 0 2px;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      opacity: 0.7;
    }
    :host {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    header,
    .path,
    .actions {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 4px;
    }
    header {
      justify-content: space-between;
    }
    h3 {
      margin: 0;
    }
    .path button {
      padding: 1px 6px;
      max-width: 150px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .list {
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .row {
      display: flex;
      align-items: center;
      gap: 6px;
      margin: 0;
      padding: 0 6px;
    }
    .row:hover {
      background: rgba(255, 255, 255, 0.07);
    }
    .row.within {
      background: rgba(79, 140, 255, 0.12);
    }
    .row.selected {
      background: rgba(79, 140, 255, 0.38);
      outline: 1px solid var(--accent);
      outline-offset: -1px;
    }
    .row.picked {
      box-shadow: inset 3px 0 var(--accent);
    }
    .dot {
      flex: none;
      width: 10px;
      height: 10px;
      border-radius: 50%;
    }
    .tool {
      flex: none;
      width: 20px;
      padding: 0;
      border: 0;
      background: transparent;
    }
    .flat {
      flex: none;
      display: flex;
      align-items: center;
      gap: 2px;
      margin: 0;
      font-size: 11px;
    }
    .fold,
    .enter {
      flex: none;
      width: 20px;
      padding: 0;
      border: 0;
      background: transparent;
    }
    .name {
      display: flex;
      flex: 1;
      justify-content: space-between;
      gap: 6px;
      min-width: 0;
      padding: 3px 0;
      border: 0;
      border-radius: 0;
      text-align: left;
      background: transparent;
    }
    .name span:first-child {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .hint {
      margin: 0;
      font-size: 12px;
    }
  `,
  template: `
    <header>
      <h3>Clusters</h3>
    </header>

          <nav class="path" aria-label="Where you are in the hierarchy">
        <button type="button" [disabled]="focus.scope().length === 0" title="The whole graph" (click)="focus.reset()">All</button>
        @for (step of path(); track step.id) {
          <span class="muted">›</span>
          <button type="button" [title]="step.id" (click)="focus.open([step.id])">{{ step.label }}</button>
        }
        @if (focus.scope().length > 1) {
          <span class="muted">› {{ focus.scope().length }} open</span>
        }
      </nav>

      <div class="actions">
        <button type="button" [disabled]="focus.scope().length === 0" title="One level up (Backspace)" (click)="focus.up()">↑ Up</button>
        <button
          type="button"
          class="primary"
          [disabled]="!canOpen()"
          title="Keep only what is inside the picked clusters and show the clusters inside them"
          (click)="navigation.openChecked()"
        >
          Open {{ store.checked().size > 0 ? '(' + store.checked().size + ')' : '' }}
        </button>
        <button type="button" [title]="store.checked().size > 0 ? 'Bring the picked clusters into view' : 'Bring everything shown into view'" (click)="navigation.fit()">⤢ Fit</button>
        <button type="button" title="Pick every cluster" (click)="store.checkAll()">Pick all</button>
        <button type="button" [disabled]="store.checked().size === 0" title="Pick none" (click)="store.uncheckAll()">None</button>
      </div>

      @if (!hierarchical()) {
        <p class="muted hint">
          The clusters are not made of the hierarchy, so they cannot be opened.
          <button type="button" (click)="clusters.groupByHierarchy()">Use the hierarchy</button>
        </p>
      }

      @if (blocks().length > 0) {
        <h4 title="Each project of the graph is a block of its own: bring it into view, flatten it, rotate around it">Projects</h4>
        <div class="list">
          @for (block of blocks(); track block.id) {
            <div class="row" [class.selected]="selections.isProject(block.id)" (contextmenu)="menus.open($event, projectTarget(block.id))">
              <label class="flat" title="Lay out what is inside this project in a plane (2D)">
                <input type="checkbox" [checked]="actions.checked('project.flat', projectTarget(block.id))" (change)="actions.run('project.flat', projectTarget(block.id), $any($event.target).checked)" />2D
              </label>
              <button type="button" class="name" [title]="block.id + ' – click to bring it into view'" (click)="actions.run('project.focus', projectTarget(block.id))">
                <span>{{ block.label }}</span>
              </button>
              <button type="button" class="tool" title="Rotate around its middle" (click)="actions.run('project.rotate', projectTarget(block.id))">◎</button>
            </div>
          }
        </div>
      }

      <h4 title="{{ hierarchical() ? 'The folders, files and types of the code, as nested clusters' : 'The groups the graph is divided in' }}">
        {{ hierarchical() ? 'Hierarchy of the clusters' : 'Clusters' }}
      </h4>
      <div class="list">
        @if (hierarchical()) {
          @for (row of rows(); track row.id) {
            <div class="row" [class.selected]="selections.isCluster(row.id)" [class.within]="selections.isInside(row.id)" [class.picked]="store.checked().has(row.id)" [style.padding-left.px]="6 + row.depth * 14" (contextmenu)="menus.open($event, clusterTarget(row.id))">
              <button type="button" class="fold" [disabled]="!row.hasChildren" [title]="row.expanded ? 'Fold' : 'Show the clusters inside'" (click)="toggle(row.id)">
                {{ row.hasChildren ? (row.expanded ? '▾' : '▸') : '' }}
              </button>
              <input type="checkbox" [checked]="store.checked().has(row.id)" title="Pick this cluster" (change)="actions.run('cluster.pick', clusterTarget(row.id))" />
              <label class="flat" title="Lay out the clusters inside this one in a plane (2D)">
                <input type="checkbox" [checked]="actions.checked('cluster.flat', clusterTarget(row.id))" (change)="actions.run('cluster.flat', clusterTarget(row.id), $any($event.target).checked)" />2D
              </label>
              <span class="dot" [style.background]="store.colorFor(row.id)"></span>
              <button type="button" class="name" [title]="row.id + ' – click to bring it into view, double-click to go into it'" (click)="actions.run('cluster.focus', clusterTarget(row.id))" (dblclick)="actions.run('cluster.enter', clusterTarget(row.id))">
                <span>{{ row.label }}</span>
                <span class="muted">{{ row.size }}</span>
              </button>
              <button type="button" class="tool" title="Rotate around its middle (P: around what was picked last)" (click)="actions.run('cluster.rotate', clusterTarget(row.id))">◎</button>
              <button type="button" class="enter" [disabled]="!row.hasChildren" title="Go into it: keep only what is inside and show the clusters inside" (click)="actions.run('cluster.enter', clusterTarget(row.id))">⏎</button>
            </div>
          } @empty {
            <p class="muted hint row">{{ empty() }}</p>
          }
        } @else {
          @for (cluster of store.clusters(); track cluster.key) {
            <div class="row" [class.selected]="selections.isCluster(cluster.key)" [class.picked]="store.checked().has(cluster.key)" (contextmenu)="menus.open($event, clusterTarget(cluster.key))">
              <input type="checkbox" [checked]="store.checked().has(cluster.key)" title="Pick this cluster" (change)="actions.run('cluster.pick', clusterTarget(cluster.key))" />
              <span class="dot" [style.background]="cluster.color"></span>
              <button type="button" class="name" [title]="cluster.label" (click)="navigation.select(cluster.key)">
                <span>{{ cluster.label }}</span>
                <span class="muted">{{ cluster.size }}</span>
              </button>
            </div>
          } @empty {
            <p class="muted hint row">{{ empty() }}</p>
          }
        }
      </div>
      <p class="muted hint">↑ ↓ ← → walk the clusters · Space: the whole graph · P: rotate around the last pick</p>
    
  `,
})
export class ClustersPanel {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  protected readonly navigation = inject(ClusterNavigationService);
  protected readonly store = inject(ClusterStoreService);
  protected readonly focus = inject(ClusterFocusService);
  protected readonly clusters = inject(ClusterService);
  private readonly pipeline = inject(PipelineService);
  protected readonly physics = inject(PhysicsService);
  protected readonly actions = inject(ActionService);
  protected readonly selections = inject(SelectionService);
  protected readonly menus = inject(ContextMenuService);
  protected readonly blocks = this.physics.blocks;

  /** The clusters opened in the list to show the ones inside them. */
  protected readonly expanded = signal<ReadonlySet<string>>(new Set());

  /** The clusters of the level being looked at, and those inside the ones opened in the list, indented: the same at every depth. */
  protected readonly rows = computed<ClusterRow[]>(() => {
    const expanded = this.expanded();
    const rows: ClusterRow[] = [];
    const walk = (items: readonly { id: string; size: number }[], depth: number) => {
      for (const { id, size } of items) {
        const children = this.focus.childrenOf(id);
        const open = expanded.has(id) && children.length > 0;
        rows.push({ id, label: shortName(id), size, depth, hasChildren: children.length > 0, expanded: open });
        if (open) walk(children, depth + 1);
      }
    };
    walk(this.focus.topLevel(), 0);
    return rows;
  });
  protected readonly hierarchical = computed(() => this.clusters.state().groupBy === 'hierarchy');

  protected readonly path = computed(() => this.focus.path().map((id) => ({ id, label: shortName(id, 1) })));
  protected readonly canOpen = computed(() => this.hierarchical() && (this.store.checked().size > 0 || this.store.selected() !== null));
  protected readonly empty = computed(() => {
    if (this.pipeline.output() === null) return 'Open a graph first.';
    const { showClusters, showClusterNames } = this.physics.config();
    return showClusters || showClusterNames
      ? 'No cluster at this level: nothing is big enough inside to make one.'
      : 'Clusters are not drawn: tick their names or their spheres in the layout (Placement).';
  });

  constructor() {
    effect(() => {
      const current = this.selections.current();
      if (current?.kind !== 'cluster' && current?.kind !== 'node') return;
      const chain = ancestorIds(current.id);
      untracked(() => {
        this.expanded.update((open) => (chain.every((id) => open.has(id)) ? open : new Set([...open, ...chain])));
        setTimeout(() => this.host.nativeElement.querySelector('.row.selected')?.scrollIntoView({ block: 'nearest' }), 60);
      });
    });
  }

  protected clusterTarget(id: string): ActionTarget {
    return { kind: 'cluster', id };
  }

  protected projectTarget(id: string): ActionTarget {
    return { kind: 'project', id };
  }

  protected toggle(id: string): void {
    this.expanded.update((open) => {
      const next = new Set(open);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
}
