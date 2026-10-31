import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, untracked, viewChild } from '@angular/core';

import { CodeEditor } from '../../core/editor/code-editor';
import { EditorService } from '../../services/editor.service';

/** Stage 4 of the workflow: the code of the selected node, to read and to change. */
@Component({
  selector: 'cv-editor-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .host {
      height: 52vh;
      min-height: 240px;
      margin: 6px 0;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 4px;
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
    .problem {
      margin: 2px 0;
      font-size: 12px;
    }
    .problem code {
      display: block;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: pre;
      opacity: 0.7;
    }
    .ok {
      color: #7bd88f;
    }
    .error {
      color: #ff8a8a;
    }
    .actions {
      display: flex;
      gap: 6px;
    }
  `,
  template: `
    @if (editor.project() === null) {
      <p class="muted">Open a graph from the catalogue, then select a node.</p>
    } @else if (editor.source(); as source) {
      <div class="head">
        <span class="tag">{{ source.kind }}</span>
        <strong [title]="source.id">{{ source.id }}</strong>
        @if (editor.dirty()) {
          <span class="tag" title="Not applied yet">modified</span>
        }
      </div>
      <p class="muted">{{ source.path }} · lines {{ source.startLine }}–{{ source.endLine }}</p>

      @if (editor.stale()) {
        <p class="error">
          The code changed since it was loaded.
          <button type="button" (click)="editor.reload()">Reload (lose my changes)</button>
        </p>
      }
      @if (editor.incoming(); as incoming) {
        <p class="muted">
          Selected: {{ incoming }}
          <button type="button" (click)="editor.openIncoming()">Open it (lose my changes)</button>
        </p>
      }

      <div #host class="host"></div>

      <div class="actions">
        <button type="button" class="primary" [disabled]="!editor.dirty() || editor.busy()" title="Write the code in the file (Ctrl+Enter)" (click)="editor.apply()">
          Apply
        </button>
        <button type="button" [disabled]="editor.busy()" (click)="editor.check()">Check</button>
        <button type="button" [disabled]="!editor.dirty()" (click)="editor.revert()">Revert</button>
      </div>

      @if (editor.message(); as message) {
        <p [class]="message.kind">{{ message.text }}</p>
      }
      @for (problem of editor.problems(); track $index) {
        <div class="problem error">
          line {{ problem.line }}:{{ problem.column }} — {{ problem.message }}
          <code>{{ problem.snippet }}</code>
        </div>
      }
    } @else {
      @if (editor.message(); as message) {
        <p [class]="message.kind">{{ message.text }}</p>
      } @else {
        <p class="muted">Click a node of the graph to see and edit its code: a file, a class, a function.</p>
      }
    }
  `,
})
export class EditorPanel {
  protected readonly editor = inject(EditorService);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');

  private codeEditor: CodeEditor | null = null;
  private shown: object | null = null;

  constructor() {
    effect(() => {
      const element = this.host()?.nativeElement;
      const source = this.editor.source();
      const text = this.editor.text();
      untracked(() => {
        if (!element || !source) {
          this.dispose();
          return;
        }
        if (!this.codeEditor) {
          this.codeEditor = new CodeEditor(
            element,
            { onChange: (changed) => this.editor.edit(changed), onSubmit: () => void this.editor.apply() },
            { text, language: source.lang, firstLine: source.startLine },
          );
        } else if (this.codeEditor.text !== text || this.shown !== source) {
          this.codeEditor.setText(text, source.startLine, source.lang);
        }
        this.shown = source;
      });
    });
    effect(() => {
      const problems = this.editor.problems();
      untracked(() => this.codeEditor?.showProblems(problems));
    });
  }

  private dispose(): void {
    this.codeEditor?.destroy();
    this.codeEditor = null;
    this.shown = null;
  }
}
