import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';

import type { TreeNode } from '../../core/files/file-tree';
import { BrowserService } from '../../services/browser.service';
import { DockService } from '../../services/dock.service';

/** The files of the project in a tree: a click opens one as a tab of the code panel. */
@Component({
  selector: 'cv-browser-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      gap: 6px;
    }
    .tree {
      flex: 1;
      overflow: auto;
      font-size: 12px;
    }
    .row {
      display: block;
      width: 100%;
      padding: 1px 4px;
      border: 0;
      background: none;
      color: inherit;
      text-align: left;
      white-space: nowrap;
      cursor: pointer;
    }
    .row:hover {
      background: var(--hover, rgb(255 255 255 / 8%));
    }
    .row.current {
      background: var(--accent-soft, rgb(80 140 255 / 25%));
    }
  `,
  template: `
    @if (files.project() === null) {
      <p class="muted">Open a graph from the catalogue to browse its files.</p>
    } @else {
      <div class="tree" role="tree">
        @for (node of files.tree(); track node.path) {
          <ng-container *ngTemplateOutlet="entry; context: { node, depth: 0 }" />
        }
      </div>
    }

    <ng-template #entry let-node="node" let-depth="depth">
      @if (node.children; as children) {
        <button type="button" class="row" role="treeitem" [style.padding-left.px]="4 + depth * 12" (click)="toggle(node)">
          {{ folded().has(node.path) ? '▸' : '▾' }} {{ node.name }}
        </button>
        @if (!folded().has(node.path)) {
          @for (child of children; track child.path) {
            <ng-container *ngTemplateOutlet="entry; context: { node: child, depth: depth + 1 }" />
          }
        }
      } @else {
        <button type="button" class="row" role="treeitem" [class.current]="node.path === files.current()" [style.padding-left.px]="16 + depth * 12" (click)="open(node.path)">
          {{ node.name }}@if (files.isDirty(node.path)) {<b> ●</b>}
        </button>
      }
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
})
export class BrowserPanel {
  protected readonly files = inject(BrowserService);
  private readonly dock = inject(DockService);
  protected readonly folded = signal<ReadonlySet<string>>(new Set());

  protected open(path: string): void {
    void this.files.open(path);
    this.dock.show('code');
  }

  protected toggle(node: TreeNode): void {
    this.folded.update((all) => {
      const next = new Set(all);
      if (!next.delete(node.path)) next.add(node.path);
      return next;
    });
  }
}
