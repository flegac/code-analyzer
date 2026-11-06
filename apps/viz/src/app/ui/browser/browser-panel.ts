import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, inject, signal, untracked, viewChild } from '@angular/core';

import { CodeEditor, type EditorLanguage } from '../../core/editor/code-editor';
import type { TreeNode } from '../../core/files/file-tree';
import { BrowserService } from '../../services/browser.service';

/** The files of the project in a tree, and an editor for the ones opened: read, change, save back to the disk. */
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
      flex: 0 0 38%;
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
    .open {
      display: flex;
      flex-wrap: wrap;
      gap: 2px;
    }
    .open span {
      padding: 1px 6px;
      border: 1px solid var(--border);
      border-radius: 3px;
      cursor: pointer;
      font-size: 11px;
    }
    .open .current {
      background: var(--accent-soft, rgb(80 140 255 / 25%));
    }
    .host {
      flex: 1;
      min-height: 160px;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    footer {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .grow {
      flex: 1;
    }
    .ok {
      color: #7bd88f;
    }
    .error {
      color: #ff8a8a;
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
      @if (files.opened().length) {
        <div class="open">
          @for (path of files.opened(); track path) {
            <span [class.current]="path === files.current()" [title]="path" (click)="files.open(path)">
              {{ name(path) }}@if (files.isDirty(path)) {<b> ●</b>}
              <button type="button" class="close" title="Close" aria-label="Close" (click)="close($event, path)">×</button>
            </span>
          }
        </div>
      }
      <div #host class="host" [hidden]="files.current() === null"></div>
      @if (files.current() !== null) {
        @if (files.message(); as message) {
          <p [class]="message.kind">{{ message.text }}</p>
        }
        <footer>
          <span class="muted grow">{{ files.current() }}</span>
          <button type="button" [disabled]="!files.dirty()" (click)="files.revert()">Revert</button>
          <button type="button" class="primary" [disabled]="!files.dirty() || files.busy()" title="Write the file (Ctrl+Enter)" (click)="files.save()">Save</button>
        </footer>
      }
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
        <button type="button" class="row" role="treeitem" [class.current]="node.path === files.current()" [style.padding-left.px]="16 + depth * 12" (click)="files.open(node.path)">
          {{ node.name }}@if (files.isDirty(node.path)) {<b> ●</b>}
        </button>
      }
    </ng-template>
  `,
  imports: [NgTemplateOutlet],
})
export class BrowserPanel implements OnDestroy {
  protected readonly files = inject(BrowserService);
  protected readonly folded = signal<ReadonlySet<string>>(new Set());
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');

  private editor: CodeEditor | null = null;
  private shown: string | null = null;

  constructor() {
    effect(() => {
      const element = this.host()?.nativeElement;
      const path = this.files.current();
      const saved = this.files.savedText();
      const text = this.files.text();
      const language = (this.files.language() ?? 'glsl') as EditorLanguage;
      untracked(() => {
        if (!element || path === null) return;
        const key = `${path}\u0000${saved}`;
        this.editor ??= new CodeEditor(element, { onChange: (value) => this.files.edit(value), onSubmit: () => void this.files.save() }, { text, language, firstLine: 1 });
        if (this.shown !== key) {
          this.editor.setText(text, 1, language);
          this.shown = key;
        }
      });
    });
  }

  protected name(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
  }

  protected toggle(node: TreeNode): void {
    this.folded.update((all) => {
      const next = new Set(all);
      if (!next.delete(node.path)) next.add(node.path);
      return next;
    });
  }

  protected close(event: Event, path: string): void {
    event.stopPropagation();
    this.files.close(path);
  }

  ngOnDestroy(): void {
    this.editor?.destroy();
  }
}
