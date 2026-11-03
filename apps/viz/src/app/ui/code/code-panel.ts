import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, untracked, viewChild } from '@angular/core';

import { CodeViewer } from '../../core/editor/code-viewer';
import { CodeService } from '../../services/code.service';

/** The code of the selected node, in its whole file with the node put forward: to read, not to change. */
@Component({
  selector: 'cv-code-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
    }
    .head {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 6px;
    }
    .head strong {
      overflow-wrap: anywhere;
    }
    .host {
      flex: 1;
      min-height: 240px;
      margin: 6px 0 0;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 4px;
    }
  `,
  template: `
    @if (code.project() === null) {
      <p class="muted">Open a graph from the catalogue, then select a node.</p>
    } @else if (code.view(); as view) {
      <div class="head">
        <span class="tag">{{ view.node.kind }}</span>
        <strong [title]="view.node.id">{{ view.node.id }}</strong>
      </div>
      <p class="muted">{{ view.node.path }} · lines {{ view.node.startLine }}–{{ view.node.endLine }}</p>
      <div #host class="host"></div>
    } @else if (code.message(); as message) {
      <p class="muted">{{ message }}</p>
    } @else {
      <p class="muted">Click a node of the graph to read its code in its file: a file, a class, a function.</p>
    }
  `,
})
export class CodePanel {
  protected readonly code = inject(CodeService);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');

  private viewer: CodeViewer | null = null;
  private shown: object | null = null;

  constructor() {
    effect(() => {
      const element = this.host()?.nativeElement;
      const view = this.code.view();
      untracked(() => {
        if (!element || !view) {
          this.dispose();
          return;
        }
        this.viewer ??= new CodeViewer(element);
        if (this.shown === view) return;
        this.shown = view;
        this.viewer.show(view.file, view.node.lang, { from: view.node.startLine, to: view.node.endLine });
      });
    });
  }

  private dispose(): void {
    this.viewer?.destroy();
    this.viewer = null;
    this.shown = null;
  }
}
