import { Injectable, computed, effect, signal } from '@angular/core';

import * as model from '../core/dock/dock-model';
import type { DockState, PanelId, ZoneId } from '../core/dock/dock-model';

// bumped when the default zones change, so a saved layout does not keep the old homes
const STORAGE_KEY = 'code-analyzer.dock.3';

/** Where the panels are: three zones around the graph, each holding its panels as tabs, with a size of its own. */
@Injectable({ providedIn: 'root' })
export class DockService {
  readonly state = signal<DockState>(read());
  /** The panel being dragged from one zone to another. */
  readonly dragging = signal<PanelId | null>(null);

  private readonly shown = computed(() => new Set(Object.values(this.state().zones).map((zone) => zone.active)));

  constructor() {
    effect(() => store(this.state()));
  }

  zone(id: ZoneId) {
    return this.state().zones[id];
  }

  /** The panel is the tab on show in its zone. */
  isShown(panel: PanelId): boolean {
    return this.shown().has(panel);
  }

  /** The panel is in a zone, on show or behind another tab. */
  isOpen(panel: PanelId): boolean {
    return model.zoneOf(this.state(), panel) !== null;
  }

  show(panel: PanelId): void {
    this.update(model.show, panel);
  }

  /** Opens panels that describe the same thing as tabs of one zone, keeping the one on show if there is one. */
  openGroup(group: readonly PanelId[]): void {
    this.state.update((state) => model.openGroup(state, group));
  }

  hide(panel: PanelId): void {
    this.update(model.hide, panel);
  }

  toggle(panel: PanelId): void {
    this.update(model.toggle, panel);
  }

  move(panel: PanelId, zone: ZoneId, index?: number): void {
    this.state.update((state) => model.move(state, panel, zone, index));
  }

  activate(zone: ZoneId, panel: PanelId): void {
    this.state.update((state) => model.activate(state, zone, panel));
  }

  resize(zone: ZoneId, size: number): void {
    this.state.update((state) => model.resize(state, zone, size));
  }

  reset(): void {
    this.state.set(model.initialDock());
  }

  private update(change: (state: DockState, panel: PanelId) => DockState, panel: PanelId): void {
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
