import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { documentKey, isDocumentTab, panelTitle } from '../../core/dock/dock-model';
import { DockService } from '../../services/dock.service';
import { DocumentsService } from '../../services/documents.service';
import { PanelView, isBare } from './panel-view';

/** The panel on show on a mobile layout: it covers the graph, under a bar with its name and the way back to the graph. */
@Component({
  selector: 'cv-mobile-sheet',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PanelView],
  styles: `
    :host {
      position: absolute;
      inset: 0;
      z-index: 20;
      display: flex;
      flex-direction: column;
      background: #1b1e24;
    }
    header {
      display: flex;
      flex: 0 0 auto;
      align-items: center;
      gap: 8px;
      height: 44px;
      padding: 0 8px 0 14px;
      background: #1d2026;
      border-bottom: 1px solid var(--border);
    }
    h2 {
      flex: 1;
      margin: 0;
      overflow: hidden;
      font-size: 1rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    button {
      min-width: 44px;
      height: 36px;
    }
    .body {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-height: 0;
      padding: 8px;
      overflow: auto;
    }
    .body.bare {
      padding: 0;
    }
  `,
  template: `
    <header>
      @if (isDocument()) {
        <button type="button" aria-label="Back to the files" (click)="dock.show('browser')">‹ Files</button>
      }
      <h2>{{ title() }}</h2>
      <button type="button" aria-label="Back to the graph" (click)="close()">3D ✕</button>
    </header>
    <div class="body" [class.bare]="bare()">
      <cv-panel-view [tab]="dock.current()" />
    </div>
  `,
})
export class MobileSheet {
  protected readonly dock = inject(DockService);
  private readonly documents = inject(DocumentsService);

  protected readonly isDocument = computed(() => {
    const tab = this.dock.current();
    return tab !== null && isDocumentTab(tab);
  });
  protected readonly bare = computed(() => isBare(this.dock.current()));
  protected readonly title = computed(() => {
    const tab = this.dock.current();
    if (tab === null) return '';
    return isDocumentTab(tab) ? this.documents.label(documentKey(tab)) : panelTitle(tab);
  });

  protected close(): void {
    const tab = this.dock.current();
    if (tab !== null) this.dock.hide(tab);
  }
}
