import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, untracked, viewChild } from '@angular/core';

import { CodeEditor } from '../../core/editor/code-editor';
import { LayoutCatalogService } from '../../services/layout-catalog.service';

/** Stage 2 of the workflow: the catalogue of layouts, each one a configuration of the view stored as yaml. */
@Component({
  selector: 'cv-layouts-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    .host {
      height: 40vh;
      min-height: 200px;
      margin: 6px 0;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    .layout-entry {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      width: 100%;
      text-align: left;
    }
    .layout-entry.selected {
      border-color: var(--accent);
    }
    .ok {
      color: #7bd88f;
    }
    .error {
      color: #ff8a8a;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
  `,
  template: `
    <div class="catalog-search">
      <h3>Layouts</h3>
      <button type="button" title="Reload the list" (click)="layouts.refresh()">🔄</button>
    </div>

    @for (entry of layouts.entries(); track entry.id) {
      <button
        type="button"
        class="card layout-entry"
        [class.selected]="layouts.selected() === entry.id"
        [class.active]="layouts.applied() === entry.id"
        (click)="layouts.select(entry.id)"
      >
        <strong>{{ entry.name }}@if (layouts.applied() === entry.id) { <span class="tag">loaded</span> }</strong>
        @if (entry.description) {
          <span class="muted">{{ entry.description }}</span>
        }
      </button>
    } @empty {
      <p class="muted">
        @if (!layouts.loaded()) {
          Loading…
        } @else if (layouts.unreachable()) {
          The code-parser server is unreachable: start it with <code>just api</code>.
        } @else {
          No layout yet. Save the current view below.
        }
      </p>
    }

    @if (layouts.selected(); as id) {
      <section class="card">
        <h3>Details · {{ id }}.yaml</h3>
        <div #host class="host"></div>
        <div class="actions">
          <button type="button" class="primary" [disabled]="layouts.busy()" title="Set the view to this layout (saves your edits first)" (click)="layouts.apply()">Load</button>
          <button type="button" [disabled]="!layouts.dirty() || layouts.busy()" title="Write the yaml (Ctrl+Enter)" (click)="layouts.save()">Save</button>
          <button type="button" [disabled]="!layouts.dirty()" (click)="layouts.revert()">Revert</button>
          <button type="button" [disabled]="layouts.busy()" title="Delete the file of this layout" (click)="layouts.remove()">Delete</button>
        </div>
      </section>
    }

    <section class="card">
      <h3>Save the current view</h3>
      <div class="row">
        <input #name class="grow" type="text" placeholder="Name of the layout" (keydown.enter)="capture(name)" />
        <button type="button" [disabled]="layouts.busy()" title="Store the blocks, the display and the placement as they are" (click)="capture(name)">Save</button>
      </div>
    </section>

    @if (layouts.message(); as message) {
      <p [class]="message.kind">{{ message.text }}</p>
    }
  `,
})
export class LayoutsPanel {
  protected readonly layouts = inject(LayoutCatalogService);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');

  private editor: CodeEditor | null = null;
  private shown: string | null = null;

  constructor() {
    if (!this.layouts.loaded()) void this.layouts.refresh();

    effect(() => {
      const element = this.host()?.nativeElement;
      const selected = this.layouts.selected();
      const saved = this.layouts.savedText();
      untracked(() => {
        if (!element || selected === null) {
          this.dispose();
          return;
        }
        if (!this.editor) {
          this.editor = new CodeEditor(
            element,
            { onChange: (text) => this.layouts.edit(text), onSubmit: () => void this.layouts.save() },
            { text: this.layouts.text(), language: 'yaml', firstLine: 1 },
          );
        } else if (this.shown !== `${selected}\u0000${saved}` || this.editor.text !== this.layouts.text()) {
          this.editor.setText(this.layouts.text(), 1, 'yaml');
        }
        this.shown = `${selected}\u0000${saved}`;
      });
    });
  }

  protected capture(input: HTMLInputElement): void {
    void this.layouts.capture(input.value).then(() => {
      if (this.layouts.message()?.kind === 'ok') input.value = '';
    });
  }

  private dispose(): void {
    this.editor?.destroy();
    this.editor = null;
    this.shown = null;
  }
}
