import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, inject, untracked, viewChild } from '@angular/core';

import { CodeEditor, type EditorLanguage } from '../../core/editor/code-editor';
import { BrowserService } from '../../services/browser.service';
import { CodeService } from '../../services/code.service';

/** The files opened from the tree or from a node, as tabs over one editor: read, change, save back to the disk. */
@Component({
  selector: 'cv-code-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      height: 100%;
      gap: 6px;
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
      min-height: 120px;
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
      <p class="muted">Open a graph from the catalogue, then select a node or open a file.</p>
    } @else {
      @if (files.opened().length) {
        <div class="open">
          @for (path of files.opened(); track path) {
            <span [class.current]="path === files.current()" [title]="path" (click)="files.open(path)">
              {{ name(path) }}@if (files.isDirty(path)) {<b> ●</b>}
              <button type="button" class="close" title="Close" aria-label="Close" (click)="close($event, path)">×</button>
            </span>
          }
        </div>
      } @else {
        <p class="muted">{{ code.message() ?? 'Select a node of the graph, or open a file from the Files panel.' }}</p>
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
  `,
})
export class CodePanel implements OnDestroy {
  protected readonly files = inject(BrowserService);
  protected readonly code = inject(CodeService);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');

  private editor: CodeEditor | null = null;
  private mounted: HTMLElement | null = null;
  private shown: string | null = null;
  private revealed: object | null = null;

  constructor() {
    effect(() => {
      const element = this.host()?.nativeElement;
      const path = this.files.current();
      const saved = this.files.savedText();
      const target = this.files.target();
      const language = (this.files.language() ?? 'glsl') as EditorLanguage;
      untracked(() => {
        if (!element || path === null) return;
        const text = this.files.text();
        if (this.mounted !== element) {
          this.editor?.destroy();
          this.editor = null;
          this.shown = null;
          this.mounted = element;
        }
        this.editor ??= new CodeEditor(element, { onChange: (value) => this.files.edit(value), onSubmit: () => void this.files.save() }, { text, language, firstLine: 1 });
        const key = `${path}\u0000${saved}`;
        if (this.shown !== key) {
          this.editor.setText(text, 1, language);
          this.shown = key;
          this.revealed = null;
        }
        if (target?.path === path && this.revealed !== target) {
          this.editor.reveal(target.range);
          this.revealed = target;
        }
      });
    });
  }

  protected name(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
  }

  protected close(event: Event, path: string): void {
    event.stopPropagation();
    this.files.close(path);
  }

  ngOnDestroy(): void {
    this.editor?.destroy();
  }
}
