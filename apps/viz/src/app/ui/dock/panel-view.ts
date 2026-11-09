import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { type TabId, isDocumentTab } from '../../core/dock/dock-model';
import { BrowserPanel } from '../browser/browser-panel';
import { CatalogPanel } from '../catalog/catalog-panel';
import { ClustersPanel } from '../clusters/clusters-panel';
import { ConfigPanel } from '../config/config-panel';
import { DocumentPanel } from '../document/document-panel';
import { ProblemsPanel } from '../problems/problems-panel';

/** The content of a tab, wherever it is shown: in a zone of the dock, or alone on a mobile layout. */
@Component({
  selector: 'cv-panel-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrowserPanel, CatalogPanel, ClustersPanel, ConfigPanel, DocumentPanel, ProblemsPanel],
  styles: `
    :host {
      display: contents;
    }
    .drop {
      margin: auto;
      padding: 0.5rem;
      text-align: center;
    }
  `,
  template: `
    @switch (tab()) {
      @case ('catalog') {
        <cv-catalog-panel />
      }
      @case ('browser') {
        <cv-browser-panel />
      }
      @case ('clusters') {
        <cv-clusters-panel />
      }
      @case ('config') {
        <cv-config />
      }
      @case ('problems') {
        <cv-problems-panel />
      }
      @default {
        @if (document(); as id) {
          <cv-document-panel [tab]="id" />
        } @else {
          <p class="drop muted">Drop a tab here</p>
        }
      }
    }
  `,
})
export class PanelView {
  readonly tab = input<TabId | null>(null);

  protected readonly document = computed(() => {
    const tab = this.tab();
    return tab !== null && isDocumentTab(tab) ? tab : null;
  });
}

/** Panels that fill their container edge to edge, without the padding of a form. */
export const isBare = (tab: TabId | null): boolean => tab === 'problems' || (tab !== null && isDocumentTab(tab));
