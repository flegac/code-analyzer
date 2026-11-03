import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';

import { DETAIL_PRESETS } from '../../core/pipeline/detail';
import { CameraService } from '../../services/camera.service';
import { StyleProfileService } from '../../services/style-profile.service';
import { ACTIVITIES, LayoutService } from '../../services/layout.service';
import { FilterCatalogService } from '../../services/filter-catalog.service';
import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { PipelineService } from '../../services/pipeline.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';

interface MenuItem {
  label?: string;
  hint?: string;
  checked?: boolean;
  disabled?: boolean;
  separator?: boolean;
  run?: () => void;
}

interface Menu {
  label: string;
  items: MenuItem[];
}

const SEPARATOR: MenuItem = { separator: true };

/** The menus along the top: File, View, and the quick choice of a layout or a style. */
@Component({
  selector: 'cv-menu-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input #folder type="file" webkitdirectory hidden (change)="openFolder($any($event.target).files)" />
    <nav class="menubar" role="menubar">
      @for (menu of menus(); track menu.label; let index = $index) {
        <div class="menu">
          <button type="button" class="menu-title" [class.open]="open() === index" (click)="toggle(index)" (mouseenter)="hover(index)">
            {{ menu.label }}
          </button>
          @if (open() === index) {
            <div class="menu-list" role="menu">
              @for (item of menu.items; track $index) {
                @if (item.separator) {
                  <hr />
                } @else {
                  <button type="button" role="menuitem" class="menu-item" [disabled]="item.disabled" (click)="run(item)">
                    <span class="check">{{ item.checked ? '✓' : '' }}</span>
                    <span class="menu-label">{{ item.label }}</span>
                    <span class="menu-hint">{{ item.hint }}</span>
                  </button>
                }
              }
            </div>
          }
        </div>
      }
    </nav>
  `,
})
export class MenuBar {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly layout = inject(LayoutService);
  private readonly scene = inject(SceneService);
  private readonly tabs = inject(TabsService);
  private readonly camera = inject(CameraService);
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly profiles = inject(StyleProfileService);
  private readonly pipeline = inject(PipelineService);

  private readonly folder = viewChild.required<ElementRef<HTMLInputElement>>('folder');

  protected readonly open = signal<number | null>(null);

  protected readonly menus = computed<Menu[]>(() => [
    this.fileMenu(),
    this.viewMenu(),
    this.choiceMenu('Placement', this.layouts, 'layouts', 'Manage the placements…'),
    this.choiceMenu('Filter', this.filters, 'filter', 'Manage the filters…'),
    this.choiceMenu('Style', this.profiles, 'style', 'Manage the styles…'),
  ]);

  constructor() {
    if (!this.layouts.loaded()) void this.layouts.refresh();
    if (!this.filters.loaded()) void this.filters.refresh();
    if (!this.profiles.loaded()) void this.profiles.refresh();
  }

  protected toggle(index: number): void {
    this.open.update((current) => (current === index ? null : index));
  }

  /** Once a menu is open, moving over the others switches to them, like a desktop menu bar. */
  protected hover(index: number): void {
    if (this.open() !== null) this.open.set(index);
  }

  protected run(item: MenuItem): void {
    this.open.set(null);
    item.run?.();
  }

  protected openFolder(files: FileList | null): void {
    if (files?.length) void this.scene.openFolder(files);
  }

  @HostListener('document:click', ['$event'])
  protected closeOnOutsideClick(event: MouseEvent): void {
    if (!this.host.nativeElement.contains(event.target as Node)) this.open.set(null);
  }

  @HostListener('document:keydown.escape')
  protected closeOnEscape(): void {
    this.open.set(null);
  }

  private fileMenu(): Menu {
    const activeTab = this.tabs.activeId();
    return {
      label: 'File',
      items: [
        { label: 'Open from the catalogue…', hint: '(', run: () => this.layout.openPanel('catalog') },
        { label: 'Parse a code base…', run: () => this.layout.parseOpen.set(true) },
        { label: 'Open a local folder…', run: () => this.folder().nativeElement.click() },
        SEPARATOR,
        { label: 'Refresh the graph', run: () => this.scene.refresh() },
        { label: 'Close the tab', disabled: activeTab === null, run: () => activeTab !== null && this.scene.closeTab(activeTab) },
      ],
    };
  }

  private viewMenu(): Menu {
    const panels = ACTIVITIES.map((activity): MenuItem => ({
      label: activity.label,
      hint: activity.key,
      checked: this.layout.sidePanel() === activity.id,
      run: () => this.layout.toggleSidePanel(activity.id),
    }));
    return {
      label: 'View',
      items: [
        ...panels,
        SEPARATOR,
        { label: 'Table of the problems', checked: this.layout.problemsTableVisible(), run: () => this.layout.toggleProblemsTable() },
        { label: 'Table of the nodes', hint: '&', checked: this.layout.tableVisible(), run: () => this.layout.toggleTable() },
        { label: 'Statistics', checked: this.layout.statsVisible(), run: () => this.layout.toggleStats() },
        { label: 'Clusters', checked: this.layout.clustersVisible(), run: () => this.layout.toggleClusters() },
        { label: 'Renderer', checked: this.layout.debugVisible(), run: () => this.layout.toggleDebug() },
        SEPARATOR,
        ...DETAIL_PRESETS.map((preset): MenuItem => ({
          label: `Detail: ${preset.label}`,
          hint: preset.budget > 0 ? `${preset.budget} nodes` : 'no limit',
          checked: this.pipeline.detail() === preset.budget,
          run: () => this.pipeline.setDetail(preset),
        })),
        SEPARATOR,
        { label: 'Fit to the screen', hint: 'Space', run: () => this.camera.zoomToFit() },
        { label: 'Reset the render', run: () => this.scene.resetRender() },
      ],
    };
  }

  /** The entries of a catalogue to switch between in one click, then the way to its panel. */
  private choiceMenu(label: string, catalog: LayoutCatalogService | FilterCatalogService | StyleProfileService, panel: 'layouts' | 'filter' | 'style', manage: string): Menu {
    const entries = catalog.entries().map((entry): MenuItem => ({
      label: entry.name,
      checked: catalog.applied() === entry.id,
      run: () => void catalog.load(entry.id),
    }));
    return {
      label,
      items: [...entries, ...(entries.length > 0 ? [SEPARATOR] : []), { label: manage, run: () => this.layout.openPanel(panel) }],
    };
  }
}
