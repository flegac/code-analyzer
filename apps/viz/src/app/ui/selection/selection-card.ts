import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { shortName } from '../../core/cluster/cluster-bounds';
import { CameraService } from '../../services/camera.service';
import { ClusterFocusService } from '../../services/cluster-focus.service';
import { ClusterShellService } from '../../services/cluster-shell.service';
import { DocumentsService } from '../../services/documents.service';
import { GraphService } from '../../services/graph.service';
import { PhysicsService } from '../../services/physics.service';

/** Room around a node brought into view, in node radii. */
const NODE_REACH = 8;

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
        <strong [title]="selection.id">{{ selection.title }}</strong>
        <button type="button" class="close" title="Unselect" (click)="clear()">×</button>
      </div>
      <div class="sub">{{ selection.subtitle }}</div>
      <div class="actions">
        @if (selection.kind === 'node') {
          <button type="button" title="Bring it into view" (click)="fitNode()">⤢ Focus</button>
          <button type="button" title="Rotate around it" (click)="pivotNode()">◎ Rotate</button>
          @if (selection.hasDocument) {
            <button type="button" title="Show its code" (click)="reveal('code')">Code</button>
            <button type="button" title="Show what is known of it" (click)="reveal('node')">Details</button>
          }
        } @else if (selection.kind === 'cluster') {
          <button type="button" title="Bring it into view" (click)="shells.fitCluster(selection.id)">⤢ Focus</button>
          <button type="button" title="Rotate around its middle" (click)="shells.pivotOnCluster(selection.id)">◎ Rotate</button>
          <label title="Lay out what is inside in a plane (2D) or in space (3D)">
            <input type="checkbox" [checked]="physics.isFlat(selection.id)" (change)="physics.setFlat(selection.id, $any($event.target).checked)" /> 2D
          </label>
          @if (selection.canEnter) {
            <button type="button" title="Go into it: keep only what is inside" (click)="shells.openIds([selection.id])">⏎ Enter</button>
          }
        } @else {
          <button type="button" title="Bring them into view" (click)="shells.fit()">⤢ Focus</button>
          <button type="button" title="Go into them: keep only what is inside" (click)="shells.openChecked()">⏎ Enter</button>
        }
      </div>
    }
  `,
})
export class SelectionCard {
  protected readonly shells = inject(ClusterShellService);
  protected readonly physics = inject(PhysicsService);
  private readonly graphs = inject(GraphService);
  private readonly focus = inject(ClusterFocusService);
  private readonly camera = inject(CameraService);
  private readonly documents = inject(DocumentsService);

  protected readonly selection = computed(() => {
    const node = this.graphs.selected();
    if (node) {
      const kind = node.read<string>('kind');
      const file = node.read<string>('file');
      return {
        kind: 'node' as const,
        id: node.id,
        title: node.read<string>('title') ?? node.read<string>('name') ?? shortName(node.id),
        subtitle: [kind, file].filter(Boolean).join(' · '),
        color: null,
        canEnter: false,
        hasDocument: this.documents.hasDocument(node.id),
      };
    }
    const checked = this.shells.checked();
    const key = this.shells.selected() ?? (checked.size === 1 ? [...checked][0] : null);
    if (key !== null) {
      const cluster = this.shells.clusters().find((entry) => entry.key === key);
      return {
        kind: 'cluster' as const,
        id: key,
        title: cluster?.label ?? shortName(key),
        subtitle: cluster ? `cluster · ${cluster.size} nodes` : 'cluster',
        color: this.shells.colorFor(key),
        canEnter: this.focus.childrenOf(key).length > 0,
        hasDocument: false,
      };
    }
    if (checked.size > 1) {
      return { kind: 'clusters' as const, id: '', title: `${checked.size} clusters picked`, subtitle: '', color: null, canEnter: false, hasDocument: false };
    }
    return null;
  });

  protected clear(): void {
    if (this.graphs.selected()) this.graphs.select(null);
    else {
      this.shells.clear();
      this.shells.uncheckAll();
    }
  }

  protected fitNode(): void {
    const node = this.graphs.selected();
    if (node) this.camera.fitSphere(node, Math.max((node.read<number>('radius') ?? 1) * NODE_REACH, 20));
  }

  protected pivotNode(): void {
    const node = this.graphs.selected();
    if (node) this.camera.pivotOn(node);
  }

  protected reveal(view: 'code' | 'node'): void {
    const node = this.graphs.selected();
    if (node) this.documents.reveal(node.id, view);
  }
}
