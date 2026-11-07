import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { type ActionTarget } from '../../core/actions/action';
import { shortName } from '../../core/cluster/cluster-bounds';
import { ActionService } from '../../services/actions.service';
import { ClusterShellService } from '../../services/cluster-shell.service';
import { GraphService } from '../../services/graph.service';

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
      <div class="sub">{{ selection.subtitle }}</div>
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
  private readonly graphs = inject(GraphService);

  protected readonly selection = computed(() => {
    const node = this.graphs.selected();
    if (node) {
      const target: ActionTarget = { kind: 'node', id: node.id };
      return {
        target,
        unselect: 'node.unselect',
        title: node.read<string>('title') ?? node.read<string>('name') ?? shortName(node.id),
        subtitle: [node.read<string>('kind'), node.read<string>('file')].filter(Boolean).join(' · '),
        color: null,
        actions: this.compactActions(target),
      };
    }
    const checked = this.shells.checked();
    const key = this.shells.selected() ?? (checked.size === 1 ? [...checked][0] : null);
    if (key !== null) {
      const cluster = this.shells.clusters().find((entry) => entry.key === key);
      const target: ActionTarget = { kind: 'cluster', id: key };
      return {
        target,
        unselect: 'cluster.unselect',
        title: cluster?.label ?? shortName(key),
        subtitle: cluster ? `cluster · ${cluster.size} nodes` : 'cluster',
        color: this.shells.colorFor(key),
        actions: this.compactActions(target),
      };
    }
    if (checked.size > 1) {
      const target: ActionTarget = { kind: 'clusters', ids: [...checked] };
      return { target, unselect: 'clusters.unselect', title: `${checked.size} clusters picked`, subtitle: '', color: null, actions: this.compactActions(target) };
    }
    return null;
  });

  private compactActions(target: ActionTarget) {
    return this.actions.actionsFor(target).filter((action) => action.compact);
  }
}
