import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { type TabId, isDocumentTab } from '../../core/dock/dock-model';
import { ClustersPanel } from '../../layout/clusters/ui/clusters-panel';
import { ConfigPanel } from '../../views/ui/config-panel';
import { DocumentPanel } from '../../workspace/ui/document-panel';
import { ProblemsPanel } from '../../analysis/ui/problems-panel';

/** The content of a tab, wherever it is shown: in a zone of the dock, or alone on a mobile layout. */
@Component({
  selector: 'cv-panel-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClustersPanel, ConfigPanel, DocumentPanel, ProblemsPanel],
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
