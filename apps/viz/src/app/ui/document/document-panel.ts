import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { type DocumentTab, documentKey } from '../../core/dock/dock-model';
import { DocumentsService, type DocumentView } from '../../services/documents.service';
import { NodeDetails } from '../../scene/ui/node-details';
import { CodeEditorView } from './code-editor';

/** One tab of the bottom zone: a file or a node, as text or, when it is a node, as what is known of it. */
@Component({
  selector: 'cv-document-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CodeEditorView, NodeDetails],
  styles: `
    :host {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
    }
    .views {
      display: flex;
      flex: 0 0 auto;
      gap: 2px;
      padding: 4px 8px;
    }
    .views button[aria-pressed='true'] {
      border-color: var(--accent);
    }
    cv-node-details {
      padding: 8px;
      overflow: auto;
    }
  `,
  template: `
    @if (document(); as document) {
      @if (both()) {
        <div class="views" role="group" aria-label="View">
          <button type="button" [attr.aria-pressed]="view() === 'code'" (click)="show('code')">Code</button>
          <button type="button" [attr.aria-pressed]="view() === 'node'" (click)="show('node')">Node</button>
        </div>
      }
      @if (view() === 'code' && document.path) {
        <cv-code-editor [path]="document.path" [range]="document.range" />
      } @else {
        <cv-node-details [nodeId]="document.nodeId" />
      }
    }
  `,
})
export class DocumentPanel {
  private readonly documents = inject(DocumentsService);
  readonly tab = input.required<DocumentTab>();

  protected readonly key = computed(() => documentKey(this.tab()));
  protected readonly document = computed(() => this.documents.documents().get(this.key()));
  protected readonly both = computed(() => !!this.document()?.path && !!this.document()?.nodeId);
  protected readonly view = computed<DocumentView>(() => {
    const document = this.document();
    return document?.path && (!document.nodeId || document.view === 'code') ? 'code' : 'node';
  });

  protected show(view: DocumentView): void {
    this.documents.setView(this.key(), view);
  }
}
