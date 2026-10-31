import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, model, untracked, viewChild } from '@angular/core';

import { CodeEditor } from '../../core/editor/code-editor';
import { LayoutCatalogService } from '../../services/layout-catalog.service';

/** Popup with the yaml of a layout, to read it, change it and save it. */
@Component({
  selector: 'cv-layout-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    dialog {
      width: min(960px, 94vw);
      max-height: 92vh;
      padding: 0;
      border: 1px solid var(--border);
      border-radius: 8px;
      color: var(--text);
      background: #22252c;
      box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
    }
    dialog::backdrop {
      background: rgba(0, 0, 0, 0.55);
    }
    .body {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 1rem;
    }
    header,
    footer {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
    }
    header {
      justify-content: space-between;
    }
    footer {
      justify-content: flex-end;
    }
    h3,
    p {
      margin: 0;
    }
    .host {
      height: 62vh;
      min-height: 280px;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 4px;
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
    <dialog #dialog aria-label="Layout" (close)="open.set(false)" (click)="closeOnBackdrop($event)">
      <div class="body">
        <header>
          <h3>{{ layouts.selected() }}.yaml @if (layouts.dirty()) { <span class="tag">modified</span> }</h3>
          <button type="button" title="Close" (click)="open.set(false)">×</button>
        </header>

        <div #host class="host"></div>

        @if (layouts.message(); as message) {
          <p [class]="message.kind">{{ message.text }}</p>
        }

        <footer>
          <button type="button" [disabled]="layouts.busy()" title="Delete the file of this layout" (click)="layouts.remove()">Delete</button>
          <span class="grow"></span>
          <button type="button" [disabled]="!layouts.dirty()" (click)="layouts.revert()">Revert</button>
          <button type="button" [disabled]="!layouts.dirty() || layouts.busy()" title="Write the yaml (Ctrl+Enter)" (click)="layouts.save()">Save</button>
          <button type="button" class="primary" [disabled]="layouts.busy()" title="Save the edits and set the view to this layout" (click)="layouts.saveAndLoad()">Save and load</button>
        </footer>
      </div>
    </dialog>
  `,
})
export class LayoutDialog {
  protected readonly layouts = inject(LayoutCatalogService);
  readonly open = model(false);

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');
  private editor: CodeEditor | null = null;
  private shown: string | null = null;

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.open() && this.layouts.selected() !== null) {
        if (!dialog.open) dialog.showModal();
        this.show();
      } else {
        if (dialog.open) dialog.close();
        this.dispose();
      }
    });
    effect(() => {
      if (this.open() && this.layouts.selected() === null) untracked(() => this.open.set(false));
    });
  }

  protected closeOnBackdrop(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) this.open.set(false);
  }

  private show(): void {
    const key = `${this.layouts.selected()}\u0000${this.layouts.savedText()}`;
    untracked(() => {
      if (!this.editor) {
        this.editor = new CodeEditor(
          this.host().nativeElement,
          { onChange: (text) => this.layouts.edit(text), onSubmit: () => void this.layouts.save() },
          { text: this.layouts.text(), language: 'yaml', firstLine: 1 },
        );
        this.editor.focus();
      } else if (this.shown !== key) {
        this.editor.setText(this.layouts.text(), 1, 'yaml');
      }
      this.shown = key;
    });
  }

  private dispose(): void {
    this.editor?.destroy();
    this.editor = null;
    this.shown = null;
  }
}
