import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { type TabId, isDocumentTab } from '../../core/dock/dock-model';
import { BrowserPanel } from '../browser/browser-panel';
import { CatalogPanel } from '../catalog/catalog-panel';
import { ClustersPanel } from '../clusters/clusters-panel';
import { ConfigPanel } from '../config/config-panel';
import { DocumentPanel } from '../document/document-panel';
import { ErrorsPanel } from '../errors/errors-panel';
import { FilterStage } from '../filter/filter-stage';
import { LayoutsPanel } from '../layouts/layouts-panel';
import { ProblemsTable } from '../problems/problems-table';
import { StylePanel } from '../style/style-panel';
import { TableDock } from '../table/table-dock';

/** The content of a tab, wherever it is shown: in a zone of the dock, or alone on a mobile layout. */
@Component({
  selector: 'cv-panel-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrowserPanel, CatalogPanel, ClustersPanel, ConfigPanel, DocumentPanel, ErrorsPanel, FilterStage, LayoutsPanel, ProblemsTable, StylePanel, TableDock],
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
      @case ('layouts') {
        <cv-layouts-panel />
      }
      @case ('filter') {
        <cv-filter-stage />
      }
      @case ('style') {
        <cv-style-panel />
      }
      @case ('clusters') {
        <cv-clusters-panel />
      }
      @case ('config') {
        <cv-config />
      }
      @case ('nodes') {
        <cv-table-dock />
      }
      @case ('errors') {
        <cv-errors-panel />
      }
      @case ('problems') {
        <cv-problems-table />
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
export const isBare = (tab: TabId | null): boolean => tab === 'nodes' || tab === 'problems' || (tab !== null && isDocumentTab(tab));
