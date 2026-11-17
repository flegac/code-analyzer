import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, computed, effect, inject, input, untracked, viewChild } from '@angular/core';

import { CodeEditor, type EditorLanguage, type LineRange } from '../../core/editor/code-editor';
import { languageOf } from '../../core/editor/file-language';
import { DocumentsService } from '../../services/documents.service';

/** The text of one file in Monaco: change it, save it back to the disk. */
@Component({
  selector: 'cv-code-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
    }
    .host {
      flex: 1;
      min-height: 80px;
      overflow: hidden;
    }
    footer {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 8px;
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
    <div #host class="host"></div>
    <footer>
      <span class="muted grow">{{ path() }}</span>
      @if (documents.message(); as message) {
        <span [class]="message.kind">{{ message.text }}</span>
      }
      <button type="button" [disabled]="!dirty()" (click)="documents.revert(path())">Revert</button>
      <button type="button" class="primary" [disabled]="!dirty() || documents.busy()" title="Write the file (Ctrl+Enter)" (click)="documents.save(path())">Save</button>
    </footer>
  `,
})
export class CodeEditorView implements OnDestroy {
  protected readonly documents = inject(DocumentsService);
  readonly path = input.required<string>();
  /** The lines to put forward. */
  readonly range = input<LineRange | null>(null);

  protected readonly dirty = computed(() => this.documents.isDirty(this.path()));
  private readonly buffer = computed(() => this.documents.buffers().get(this.path()));
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private resolveEditor: (editor: CodeEditor) => void = () => undefined;
  private readonly editor = new Promise<CodeEditor>((resolve) => (this.resolveEditor = resolve));
  private shown: string | null = null;
  private revealed: LineRange | null | undefined;
  private destroyed = false;

  constructor() {
    afterNextRender(() => {
      const callbacks = { onChange: (text: string) => this.documents.edit(this.path(), text), onSubmit: () => void this.documents.save(this.path()) };
      void CodeEditor.create(this.host().nativeElement, callbacks).then((editor) => (this.destroyed ? editor.destroy() : this.resolveEditor(editor)));
    });
    effect(() => {
      const path = this.path();
      const text = this.buffer()?.text;
      const range = this.range();
      if (text === undefined) return;
      untracked(() => void this.show(path, text, range));
    });
    effect(() => {
      const path = this.path();
      this.buffer()?.text;
      return untracked(() => this.documents.scheduleCheck(path));
    });
    effect(() => {
      const problems = this.documents.problemsOf(this.path());
      untracked(() => void this.editor.then((editor) => editor.showProblems(problems)));
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    void this.editor.then((editor) => editor.destroy());
  }

  private async show(path: string, text: string, range: LineRange | null): Promise<void> {
    const editor = await this.editor;
    if (this.destroyed) return;
    editor.open(path, text, (languageOf(path) ?? 'glsl') as EditorLanguage);
    if (this.shown !== path) editor.showProblems(this.documents.problemsOf(path));
    this.shown = path;
    if (this.revealed !== range) {
      editor.reveal(range);
      this.revealed = range;
    }
  }
}
