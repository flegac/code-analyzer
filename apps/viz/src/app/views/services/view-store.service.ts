import { Injectable, effect, inject, signal, untracked } from '@angular/core';

import type { StoredView } from '../operations/stored-view';
import { AuthService } from '../../workspace/services/auth.service';
import { ApiService } from '../../workspace/services/api.service';
import { ClusterService } from '../../layout/clusters/services/cluster.service';
import { FilterCatalogService } from './filter-catalog.service';
import { LayoutCatalogService } from './layout-catalog.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { PipelineService } from './pipeline.service';
import { StyleProfileService } from './style-profile.service';
import { TabsService } from '../../workspace/services/tabs.service';
import { VisualService } from './visual.service';

/** How long the view must stay unchanged before it is written. */
const SAVE_DELAY_MS = 800;

/** Writes the view of the project shown into its `config.json`, a moment after it changes. */
@Injectable({ providedIn: 'root' })
export class ViewStoreService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly tabs = inject(TabsService);
  private readonly pipeline = inject(PipelineService);
  private readonly clusters = inject(ClusterService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly styles = inject(StyleProfileService);
  private readonly known = new Map<string, string>();
  private pending: { id: string; view: StoredView } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** False while a project is being opened: what the view goes through then is not what the user chose. */
  readonly armed = signal(false);

  constructor() {
    effect(() => {
      const id = this.tabs.activeId();
      const view: StoredView = {
        blocks: this.pipeline.effectiveBlocks(),
        libraries: this.pipeline.libraries(),
        cluster: this.clusters.state(),
        visual: this.visual.config(),
        physics: this.physics.config(),
        hideTests: this.pipeline.hideTests(),
        applied: { layout: this.layouts.applied(), filter: this.filters.applied(), style: this.styles.applied() },
      };
      if (!this.armed() || id === null || id.startsWith('local:')) return;
      untracked(() => this.schedule(id, view));
    });
  }

  /** Remembers what the project already holds, so that restoring it is not written back. */
  remember(id: string, view: unknown): void {
    if (view) this.known.set(id, JSON.stringify(view));
    else this.known.delete(id);
  }

  /** Writes at once what waits to be written. */
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    const pending = this.pending;
    this.pending = null;
    // a guest looks at the views the others see: theirs are not written
    if (!pending || !this.auth.can('settings')) return;
    const text = JSON.stringify(pending.view);
    if (this.known.get(pending.id) === text) return;
    try {
      const config = await this.api.config(pending.id).catch(() => ({}));
      await this.api.saveConfig(pending.id, { ...config, view: pending.view });
      this.known.set(pending.id, text);
    } catch {
      // the view is only a convenience: a server that cannot be reached loses it
    }
  }

  private schedule(id: string, view: StoredView): void {
    if (this.pending && this.pending.id !== id) void this.flush();
    this.pending = { id, view };
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }
}
