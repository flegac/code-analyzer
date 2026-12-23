import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, afterNextRender, computed, effect, inject, input, untracked, viewChild } from '@angular/core';

import { CodeEditor, type EditorLanguage, type LineRange } from '../../core/editor/code-editor';
import { languageOf } from '../../core/editor/file-language';
import { DocumentsService } from '../../services/documents.service';

/** The text of one file in Monaco, to read: sources are not changed from the viewer. */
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
      gap: 6px;
      padding: 4px 8px;
    }
    .grow {
      flex: 1;
    }
    .error {
      color: #ff8a8a;
    }
  `,
  template: `
    <div #host class="host"></div>
    <footer>
      <span class="muted grow">{{ path() }}</span>
      @if (documents.error(); as error) {
        <span class="error">{{ error }}</span>
      }
    </footer>
  `,
})
export class CodeEditorView implements OnDestroy {
  protected readonly documents = inject(DocumentsService);
  readonly path = input.required<string>();
  /** The lines to put forward. */
  readonly range = input<LineRange | null>(null);

  private readonly text = computed(() => this.documents.texts().get(this.path()));
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private resolveEditor: (editor: CodeEditor) => void = () => undefined;
  private readonly editor = new Promise<CodeEditor>((resolve) => (this.resolveEditor = resolve));
  private revealed: LineRange | null | undefined;
  private destroyed = false;

  constructor() {
    afterNextRender(() => {
      void CodeEditor.create(this.host().nativeElement).then((editor) => (this.destroyed ? editor.destroy() : this.resolveEditor(editor)));
    });
    effect(() => {
      const path = this.path();
      const text = this.text();
      const range = this.range();
      if (text === undefined) return;
      untracked(() => void this.show(path, text, range));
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
    if (this.revealed !== range) {
      editor.reveal(range);
      this.revealed = range;
    }
  }
}
