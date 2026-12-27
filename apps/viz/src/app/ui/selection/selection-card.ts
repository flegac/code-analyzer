import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { type ActionTarget } from '../../core/actions/action';
import { shortName } from '../../layout/clusters/operations/cluster-bounds';
import { LEVEL_RINGS } from '../../core/render/cluster-shells';
import { ActionService } from '../../services/actions.service';
import { ClusterShellService } from '../../layout/clusters/services/cluster-shell.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { SelectionService } from '../../services/selection.service';
import { GraphService } from '../../graph/services/graph.service';

/** What is selected in the view, and what can be done with it: a small card in a corner, out of the way. */
@Component({
  selector: 'cv-selection-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'overlay panel', '[hidden]': '!selection()' },
  styles: `
    :host {
      top: 8px;
      right: 8px;
      width: 220px;
      padding: 6px 8px;
      font-size: 0.76rem;
      opacity: 0.92;
    }
    :host([hidden]) {
      display: none;
    }
    :host(:hover) {
      opacity: 1;
    }
    .title {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .title strong {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .dot {
      flex: 0 0 auto;
      width: 9px;
      height: 9px;
      border-radius: 50%;
    }
    .sub {
      margin: 2px 0 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      opacity: 0.65;
    }
    .rings {
      display: flex;
      gap: 8px;
      margin-bottom: 4px;
      font-size: 0.68rem;
      opacity: 0.75;
    }
    .rings i {
      display: inline-block;
      width: 8px;
      height: 8px;
      margin-right: 3px;
      border: 2px solid;
      border-radius: 50%;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px;
    }
    .actions button {
      padding: 1px 6px;
      font-size: 0.72rem;
    }
    .path {
      display: flex;
      flex-wrap: wrap;
      gap: 2px;
      margin-top: 2px;
    }
    .crumb {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      padding: 0 4px;
      border: 0;
      background: transparent;
      opacity: 0.7;
      font-size: 0.7rem;
    }
    .crumb:hover {
      opacity: 1;
      text-decoration: underline;
    }
    .crumb + .crumb::before {
      content: '› ';
    }
    .close {
      padding: 0 5px;
      line-height: 1.2;
    }
  `,
  template: `
    @if (selection(); as selection) {
      <div class="title">
        @if (selection.color) {
          <span class="dot" [style.background]="selection.color"></span>
        }
        <strong [title]="selection.title">{{ selection.title }}</strong>
        <button type="button" class="close" title="Unselect" (click)="actions.run(selection.unselect, selection.target)">×</button>
      </div>
      @if (levelsUp().length > 0) {
        <div class="path">
          @for (level of levelsUp(); track level.target.kind + level.label) {
            <button type="button" class="crumb" [title]="'Select ' + level.label" (click)="selections.choose(level.target)">{{ level.label }}</button>
          }
        </div>
      }
      <div class="sub">{{ selection.subtitle }}</div>
      @if (selection.target.kind === 'cluster') {
        <div class="rings">
          @for (ring of rings; track ring.label) {
            <span><i [style.border-color]="ring.color"></i>{{ ring.label }}</span>
          }
        </div>
      }
      <div class="actions">
        @for (action of selection.actions; track action.id) {
          @if (action.checked === null) {
            <button type="button" [title]="action.hint" (click)="actions.run(action.id, selection.target)">{{ action.glyph }} {{ action.label }}</button>
          } @else {
            <label [title]="action.hint">
              <input type="checkbox" [checked]="action.checked" (change)="actions.run(action.id, selection.target, $any($event.target).checked)" /> {{ action.label }}
            </label>
          }
        }
      </div>
    }
  `,
})
export class SelectionCard {
  protected readonly actions = inject(ActionService);
  private readonly shells = inject(ClusterShellService);
  protected readonly selections = inject(SelectionService);
  private readonly physics = inject(PhysicsService);
  private readonly graphs = inject(GraphService);

  /** What the rings drawn in the view stand for. */
  protected readonly rings = [
    { label: 'current', color: LEVEL_RINGS.current.color },
    { label: 'parent', color: LEVEL_RINGS.parent.color },
    { label: 'inside', color: LEVEL_RINGS.child.color },
  ];

  protected readonly selection = computed(() => {
    const target = this.selections.current();
    if (!target) return null;
    return { target, unselect: `${target.kind}.unselect`, ...this.describe(target), actions: this.actions.actionsFor(target).filter((action) => action.compact) };
  });

  protected readonly levelsUp = computed(() => this.selections.levelsUp().map((target) => ({ target, label: target.kind === 'cluster' ? (target.id.split('.').pop() ?? target.id) : this.describe(target).title })));

  private describe(target: ActionTarget): { title: string; subtitle: string; color: string | null } {
    switch (target.kind) {
      case 'node': {
        const node = this.graphs.findNode(target.id);
        return {
          title: node?.read<string>('title') ?? node?.read<string>('name') ?? shortName(target.id),
          subtitle: [node?.read<string>('kind'), node?.read<string>('file')].filter(Boolean).join(' · '),
          color: null,
        };
      }
      case 'cluster': {
        const cluster = this.shells.clusters().find((entry) => entry.key === target.id);
        // a sub-cluster of a community is named by the layout, its id saying nothing
        const sphere = cluster ? undefined : this.physics.solarClusters().find((solar) => solar.id === target.id);
        return { title: cluster?.label ?? sphere?.name ?? shortName(target.id), subtitle: cluster ? `cluster · ${cluster.size} nodes` : 'cluster', color: this.shells.colorFor(target.id) };
      }
      case 'project': {
        const block = this.physics.blocks().find((candidate) => candidate.id === target.id);
        return { title: block?.label ?? target.id, subtitle: block ? `project · ${block.languages.join(', ')}` : 'project', color: null };
      }
      case 'clusters':
        return { title: `${target.ids.length} clusters picked`, subtitle: '', color: null };
    }
  }
}
