import { Injectable, computed, effect, inject, signal } from '@angular/core';

import * as model from '../core/dock/dock-model';
import type { DockState, TabId, ZoneId } from '../core/dock/dock-model';
import { isDocumentTab } from '../core/dock/dock-model';
import { LayoutModeService } from './layout-mode.service';

// bumped when the default zones change, so a saved layout does not keep the old homes
const STORAGE_KEY = 'code-analyzer.dock.5';

/**
 * Where the panels are: three zones around the graph, each holding its panels as tabs, with a size of its own.
 * On a mobile layout there are no zones to see: one tab at a time fills the screen, and the zones wait for the desktop.
 */
@Injectable({ providedIn: 'root' })
export class DockService {
  readonly state = signal<DockState>(read());
  /** The panel being dragged from one zone to another. */
  readonly dragging = signal<TabId | null>(null);

  /** The tab filling the screen on a mobile layout. */
  readonly current = signal<TabId | null>(null);

  private readonly mobile = inject(LayoutModeService).mobile;
  /** Documents opened on a mobile layout: kept while another tab is on show. */
  private readonly held = signal<ReadonlySet<TabId>>(new Set());
  private readonly shown = computed(() => new Set(Object.values(this.state().zones).map((zone) => zone.active)));

  constructor() {
    effect(() => store(this.state()));
  }

  /** Every tab open, in any zone. */
  readonly tabs = computed(() => new Set([...Object.values(this.state().zones).flatMap((zone) => zone.panels), ...this.held()]));

  zone(id: ZoneId) {
    return this.state().zones[id];
  }

  /** The panel is the tab on show in its zone. */
  isShown(panel: TabId): boolean {
    return this.mobile() ? this.current() === panel : this.shown().has(panel);
  }

  /** The panel is in a zone, on show or behind another tab. */
  isOpen(panel: TabId): boolean {
    return this.mobile() ? this.current() === panel : model.zoneOf(this.state(), panel) !== null;
  }

  show(panel: TabId): void {
    if (this.mobile()) this.showAlone(panel);
    else this.update(model.show, panel);
  }

  hide(panel: TabId): void {
    if (this.mobile()) this.hideAlone(panel);
    else this.update(model.hide, panel);
  }

  toggle(panel: TabId): void {
    if (this.isShown(panel)) this.hide(panel);
    else this.show(panel);
  }

  move(panel: TabId, zone: ZoneId, index?: number): void {
    this.state.update((state) => model.move(state, panel, zone, index));
  }

  activate(zone: ZoneId, panel: TabId): void {
    this.state.update((state) => model.activate(state, zone, panel));
  }

  resize(zone: ZoneId, size: number): void {
    this.state.update((state) => model.resize(state, zone, size));
  }

  reset(): void {
    this.state.set(model.initialDock());
  }

  private showAlone(panel: TabId): void {
    this.current.set(panel);
    if (isDocumentTab(panel)) this.held.update((held) => new Set(held).add(panel));
  }

  private hideAlone(panel: TabId): void {
    if (this.current() === panel) this.current.set(null);
    this.held.update((held) => new Set([...held].filter((other) => other !== panel)));
  }

  private update(change: (state: DockState, panel: TabId) => DockState, panel: TabId): void {
    this.state.update((state) => change(state, panel));
  }
}

function read(): DockState {
  try {
    return model.restore(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null'));
  } catch {
    return model.initialDock();
  }
}

function store(state: DockState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // storage can be refused: the layout then lasts for the session only
  }
}
