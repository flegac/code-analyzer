import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, effect, input, untracked, viewChild } from '@angular/core';

import { CodeEditor } from '../../core/editor/code-editor';
import type { YamlCatalog } from '../../services/yaml-catalog';

/** The yaml file of the open entry of a catalogue: an editor, and the buttons to save, revert, load or delete it. */
@Component({
  selector: 'cv-yaml-pane',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
    }
    .host {
      height: 58vh;
      min-height: 260px;
      overflow: hidden;
      border: 1px solid var(--border);
      border-radius: 4px;
    }
    p {
      margin: 0;
    }
    footer {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-wrap: wrap;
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
    @let catalog = source();
    <p class="muted">{{ catalog.selected() }}.yaml @if (catalog.dirty()) { <span class="tag">modified</span> }</p>
    <div #host class="host"></div>
    @if (catalog.message(); as message) {
      <p [class]="message.kind">{{ message.text }}</p>
    }
    <footer>
      <button type="button" [disabled]="catalog.busy()" title="Delete the file" (click)="catalog.remove()">Delete</button>
      <span class="grow"></span>
      <button type="button" [disabled]="!catalog.dirty()" (click)="catalog.revert()">Revert</button>
      <button type="button" [disabled]="!catalog.dirty() || catalog.busy()" title="Write the yaml (Ctrl+Enter)" (click)="catalog.save()">Save</button>
      <button type="button" class="primary" [disabled]="catalog.busy()" title="Save the edits and set the view to it" (click)="catalog.saveAndLoad()">Save and load</button>
    </footer>
  `,
})
export class YamlPane implements OnDestroy {
  readonly source = input.required<YamlCatalog<{ name: string }>>();
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('host');

  private ready: Promise<CodeEditor> | null = null;
  private destroyed = false;

  constructor() {
    effect(() => {
      const catalog = this.source();
      const name = catalog.selected();
      const text = catalog.text();
      untracked(() => void this.show(catalog, `${name}.yaml`, text));
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    void this.ready?.then((editor) => editor.destroy());
  }

  private async show(catalog: YamlCatalog<{ name: string }>, path: string, text: string): Promise<void> {
    this.ready ??= CodeEditor.create(this.host().nativeElement, { onChange: (value) => catalog.edit(value), onSubmit: () => void catalog.save() }).then((editor) => (editor.focus(), editor));
    const editor = await this.ready;
    if (!this.destroyed) editor.open(path, text, 'yaml');
  }
}
