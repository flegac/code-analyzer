import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';

import { MIN_SIZE, PANELS, type PanelId, type TabId, type ZoneId, documentKey, isDocumentTab } from '../../core/dock/dock-model';
import { DockService } from '../../services/dock.service';
import { DocumentsService } from '../../services/documents.service';
import { BrowserPanel } from '../browser/browser-panel';
import { CatalogPanel } from '../catalog/catalog-panel';
import { ClustersPanel } from '../clusters/clusters-panel';
import { ConfigPanel } from '../config/config-panel';
import { DocumentPanel } from '../document/document-panel';
import { FilterStage } from '../filter/filter-stage';
import { LayoutsPanel } from '../layouts/layouts-panel';
import { LegendPanel } from '../legend/legend-panel';
import { ProblemsTable } from '../problems/problems-table';
import { StylePanel } from '../style/style-panel';
import { TableDock } from '../table/table-dock';
import { ViewSettings } from '../view/view-settings';

/** Room a zone keeps while a panel is dragged and the zone is empty, so that it can be dropped there. */
const DROP_SIZE = 140;
const MAX_SHARE = 0.7;
const TITLES = new Map<PanelId, string>(PANELS.map((panel) => [panel.id, panel.title]));

/** One of the three zones around the graph: the tabs of its panels, the panel on show, and an edge to resize it. */
@Component({
  selector: 'cv-dock-zone',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrowserPanel, CatalogPanel, ClustersPanel, ConfigPanel, DocumentPanel, FilterStage, LayoutsPanel, LegendPanel, ProblemsTable, StylePanel, TableDock, ViewSettings],
  styles: `
    :host {
      display: contents;
    }
    .zone {
      position: relative;
      display: flex;
      flex: 0 0 auto;
      flex-direction: column;
      box-sizing: border-box;
      min-width: 0;
      min-height: 0;
      background: #1b1e24;
    }
    .left {
      border-right: 1px solid var(--border);
    }
    .right {
      border-left: 1px solid var(--border);
    }
    .bottom {
      border-top: 1px solid var(--border);
    }
    .grip {
      position: absolute;
      z-index: 6;
      background: transparent;
    }
    .grip:hover,
    .grip.active {
      background: var(--accent);
    }
    .left .grip {
      top: 0;
      right: -3px;
      bottom: 0;
      width: 5px;
      cursor: ew-resize;
    }
    .right .grip {
      top: 0;
      bottom: 0;
      left: -3px;
      width: 5px;
      cursor: ew-resize;
    }
    .bottom .grip {
      top: -3px;
      right: 0;
      left: 0;
      height: 5px;
      cursor: ns-resize;
    }
    .strip {
      display: flex;
      flex: 0 0 auto;
      align-items: stretch;
      min-height: 30px;
      overflow-x: auto;
      background: #1d2026;
      scrollbar-width: none;
    }
    .tab {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 6px 0 10px;
      font-size: 0.78rem;
      white-space: nowrap;
      color: var(--muted);
      cursor: pointer;
      user-select: none;
      border-top: 2px solid transparent;
      background: #23262d;
    }
    .tab.active {
      color: var(--text);
      border-top-color: var(--accent);
      background: #1b1e24;
    }
    .tab.over {
      outline: 1px dashed var(--accent);
      outline-offset: -3px;
    }
    .close {
      width: 16px;
      height: 16px;
      padding: 0;
      line-height: 1;
      border: 0;
      background: transparent;
    }
    .close:hover {
      background: rgba(255, 255, 255, 0.15);
    }
    .body {
      display: flex;
      flex: 1;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      padding: 8px;
      overflow: auto;
      scrollbar-width: thin;
    }
    .body.bare {
      padding: 0;
    }
    .drop {
      margin: auto;
      padding: 0.5rem;
      text-align: center;
    }
    .dropping {
      outline: 2px dashed var(--accent);
      outline-offset: -4px;
    }
  `,
  template: `
    @if (panels().length > 0 || dock.dragging()) {
      <section class="zone" [class]="zone()" [class.dropping]="dock.dragging() && panels().length === 0" [style.width.px]="side() ? width() : null" [style.height.px]="side() ? null : width()">
        <div class="grip" title="Drag to resize" (pointerdown)="startResize($event)"></div>
        <div class="strip" (dragover)="allowDrop($event)" (drop)="drop($event)">
          @for (id of panels(); track id; let index = $index) {
            <div
              class="tab"
              role="tab"
              [class.active]="id === active()"
              [attr.aria-selected]="id === active()"
              draggable="true"
              (dragstart)="dragStart($event, id)"
              (dragend)="dock.dragging.set(null)"
              (dragover)="allowDrop($event)"
              (drop)="drop($event, index)"
              (click)="dock.activate(zone(), id)"
            >
              {{ title(id) }}
              <button type="button" class="close" title="Close" aria-label="Close" (click)="close($event, id)">×</button>
            </div>
          }
        </div>
        <div class="body" [class.bare]="bare()" (dragover)="allowDrop($event)" (drop)="drop($event)">
          @switch (active()) {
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
            @case ('view') {
              <cv-view-settings />
            }
            @case ('config') {
              <cv-config />
            }
            @case ('legend') {
              <cv-legend />
            }
            @case ('nodes') {
              <cv-table-dock />
            }
            @case ('problems') {
              <cv-problems-table />
            }
            @default {
              @if (document(); as tab) {
                <cv-document-panel [tab]="tab" />
              } @else {
                <p class="drop muted">Drop a tab here</p>
              }
            }
          }
        </div>
      </section>
    }
  `,
})
export class DockZone {
  protected readonly dock = inject(DockService);
  private readonly documents = inject(DocumentsService);
  readonly zone = input.required<ZoneId>();

  protected readonly panels = computed(() => this.dock.zone(this.zone()).panels);
  protected readonly active = computed(() => this.dock.zone(this.zone()).active);
  protected readonly side = computed(() => this.zone() !== 'bottom');
  protected readonly document = computed(() => {
    const active = this.active();
    return active !== null && isDocumentTab(active) ? active : null;
  });
  protected readonly bare = computed(() => this.active() === 'nodes' || this.active() === 'problems' || this.document() !== null);
  protected readonly width = computed(() => (this.panels().length === 0 ? DROP_SIZE : this.dock.zone(this.zone()).size));

  protected title(tab: TabId): string {
    return isDocumentTab(tab) ? this.documents.label(documentKey(tab)) : (TITLES.get(tab) ?? tab);
  }

  protected close(event: Event, panel: TabId): void {
    event.stopPropagation();
    this.dock.hide(panel);
  }

  protected dragStart(event: DragEvent, panel: TabId): void {
    event.dataTransfer?.setData('text/plain', panel);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    this.dock.dragging.set(panel);
  }

  protected allowDrop(event: DragEvent): void {
    if (this.dock.dragging()) event.preventDefault();
  }

  protected drop(event: DragEvent, index?: number): void {
    const panel = this.dock.dragging();
    if (!panel) return;
    event.preventDefault();
    event.stopPropagation();
    this.dock.dragging.set(null);
    this.dock.move(panel, this.zone(), index);
  }

  protected startResize(event: PointerEvent): void {
    const grip = event.currentTarget as HTMLElement;
    const zone = this.zone();
    const start = this.dock.zone(zone).size;
    const origin = zone === 'bottom' ? event.clientY : event.clientX;
    // a zone on the right or at the bottom grows when its edge moves away from the graph
    const direction = zone === 'left' ? 1 : -1;
    const room = (zone === 'bottom' ? window.innerHeight : window.innerWidth) * MAX_SHARE;
    grip.setPointerCapture(event.pointerId);
    const move = (pointer: PointerEvent) => {
      const at = zone === 'bottom' ? pointer.clientY : pointer.clientX;
      this.dock.resize(zone, Math.min(room, Math.max(MIN_SIZE, start + direction * (at - origin))));
    };
    const stop = () => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', stop);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', stop);
  }
}
