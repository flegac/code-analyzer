import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, signal, viewChild } from '@angular/core';

import { DockService } from '../../services/dock.service';
import { AnalysisService } from '../../services/analysis.service';
import { AuthService } from '../../services/auth.service';
import { ExportService } from '../../services/export.service';
import { ServerService } from '../../services/server.service';
import { RecentProjectsService } from '../../services/recent-projects.service';
import { ClusterShellService } from '../../services/cluster-shell.service';
import { StyleProfileService } from '../../services/style-profile.service';
import { ACTIVITY_GROUPS, LayoutService } from '../../services/layout.service';
import { FilterCatalogService } from '../../services/filter-catalog.service';
import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { ReportService } from '../../services/report.service';
import { SceneService } from '../../services/scene.service';
import { TabsService } from '../../services/tabs.service';
import { LayoutModeService } from '../../services/layout-mode.service';
import { MODE_PREFERENCES, type ModePreference } from '../../core/dock/layout-mode';
import { MobileMenu } from './mobile-menu';
import { type Menu, type MenuItem, SEPARATOR } from './menu-types';

/** The menus along the top: File, View and Operations. */
@Component({
  selector: 'cv-menu-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MobileMenu],
  template: `
    <input #folder type="file" webkitdirectory hidden (change)="openFolder($any($event.target).files)" />
    @if (mode.mobile()) {
      <cv-mobile-menu [menus]="menus()" [panels]="panels()" [title]="title()" (picked)="run($event)" />
    } @else {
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
    }
  `,
})
export class MenuBar {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly mode = inject(LayoutModeService);
  private readonly layout = inject(LayoutService);
  private readonly dock = inject(DockService);
  private readonly scene = inject(SceneService);
  private readonly tabs = inject(TabsService);
  private readonly shells = inject(ClusterShellService);
  private readonly report = inject(ReportService);
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly profiles = inject(StyleProfileService);
  private readonly analysis = inject(AnalysisService);
  private readonly recents = inject(RecentProjectsService);
  private readonly exporter = inject(ExportService);
  private readonly server = inject(ServerService);
  private readonly auth = inject(AuthService);

  private readonly folder = viewChild.required<ElementRef<HTMLInputElement>>('folder');

  protected readonly open = signal<number | null>(null);
  protected readonly title = computed(() => this.tabs.active()?.title ?? 'Code Viz 3D');

  protected readonly panels = computed<MenuItem[]>(() => ACTIVITY_GROUPS.flat().map((activity) => this.panelItem(activity, false)));

  protected readonly menus = computed<Menu[]>(() => [
    this.fileMenu(),
    this.viewMenu(),
    this.operationsMenu(),
    this.settingsMenu(),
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
    if (!item.keepOpen) this.open.set(null);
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

  private openParse(source: 'folder' | 'git' | 'database'): void {
    this.layout.parseSource.set(source);
    this.layout.parseOpen.set(true);
  }

  private fileMenu(): Menu {
    const activeTab = this.tabs.activeId();
    const source = activeTab !== null && this.recents.sourceOf(activeTab);
    return {
      label: 'File',
      items: [
        { label: 'Open a project…', hint: '(', run: () => this.layout.parseOpen.set(true) },
        { label: 'Open a folder of this computer…', run: () => this.folder().nativeElement.click() },
        ...this.recentItems(),
        SEPARATOR,
        { label: 'Import a code base from the server…', disabled: !this.auth.can('serverFiles'), run: () => this.openParse('folder') },
        { label: 'Import a git repository…', run: () => this.openParse('git') },
        { label: 'Read the data model of a database…', disabled: !this.auth.can('databases'), run: () => this.openParse('database') },
        SEPARATOR,
        {
          label: source ? 'Analyse again from its source' : 'Draw the graph again',
          disabled: activeTab === null || this.analysis.busy(),
          run: () => activeTab !== null && void this.analysis.reload(activeTab),
        },
        { label: 'Close the tab', disabled: activeTab === null, run: () => activeTab !== null && this.scene.closeTab(activeTab) },
      ],
    };
  }

  private recentItems(): MenuItem[] {
    const recent = this.recents.projects();
    if (recent.length === 0) return [SEPARATOR, { label: 'No recent project', disabled: true }];
    return [
      SEPARATOR,
      { label: 'Recent projects', disabled: true },
      ...recent.map((project): MenuItem => ({
        label: project.name,
        hint: project.source?.git ? 'git' : project.source ? 'folder' : '',
        run: () => void this.analysis.openRecent(project.name),
      })),
      { label: 'Clear the recent projects', run: () => this.recents.clear() },
    ];
  }

  private settingsMenu(): Menu {
    return {
      label: 'Settings',
      items: [
        { label: 'Supported languages and plugins…', run: () => this.layout.languagesOpen.set(true) },
        { label: 'Server connection…', hint: this.server.status() === 'connected' ? 'connected' : 'not connected', run: () => this.layout.serverOpen.set(true) },
        ...this.accountItems(),
      ],
    };
  }

  private accountItems(): MenuItem[] {
    const account = this.auth.account();
    return account ? [SEPARATOR, { label: 'Sign out', hint: account.name, run: () => void this.auth.signOut() }] : [];
  }

  /** Operations that produce something from the project; each opens its result in a popup. */
  private operationsMenu(): Menu {
    return {
      label: 'Operations',
      items: [
        { label: 'Problems report…', disabled: !this.report.hasProject(), run: () => void this.report.show() },
        SEPARATOR,
        { label: 'Export the view as SVG', disabled: !this.exporter.hasView(), run: () => this.exporter.save('svg') },
        { label: 'Export the view as an HTML page', disabled: !this.exporter.hasView(), run: () => this.exporter.save('html') },
      ],
    };
  }

  private viewMenu(): Menu {
    const group = (activities: (typeof ACTIVITY_GROUPS)[number]): MenuItem[] => activities.map((activity) => this.panelItem(activity, true));
    const docked = this.mode.mobile()
      ? []
      : [...ACTIVITY_GROUPS.flatMap((activities, index) => (index === 0 ? group(activities) : [SEPARATOR, ...group(activities)])), SEPARATOR];
    return {
      label: 'View',
      items: [
        ...docked,
        { label: 'Statistics…', run: () => this.layout.statsOpen.set(true) },
        SEPARATOR,
        ...this.layoutItems(),
        { label: 'Reset the layout of the panels', run: () => this.dock.reset() },
        { label: 'Reset the view', hint: 'Space', run: () => this.shells.showAll() },
        { label: 'Reset the render', run: () => this.scene.resetRender() },
      ],
    };
  }

  private panelItem(activity: (typeof ACTIVITY_GROUPS)[number][number], keepOpen: boolean): MenuItem {
    return { label: activity.label, hint: activity.key, checked: this.dock.isOpen(activity.id), keepOpen, run: () => this.dock.toggle(activity.id) };
  }

  /** Desktop or mobile layout, or whichever follows the size of the window. */
  private layoutItems(): MenuItem[] {
    const names: Record<ModePreference, string> = {
      auto: 'Layout: automatic (by window size)',
      desktop: 'Layout: always desktop (docked panels)',
      mobile: 'Layout: always mobile (one panel)',
    };
    return MODE_PREFERENCES.map((preference) => ({
      label: names[preference],
      hint: preference === 'auto' ? `now ${this.mode.mode()}` : '',
      checked: this.mode.preference() === preference,
      run: () => this.mode.preference.set(preference),
    }));
  }
}
