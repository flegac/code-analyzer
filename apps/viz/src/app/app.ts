import { ClusterMatrix } from './layout/clusters/ui/cluster-matrix';
import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';

import { AuthService } from './workspace/services/auth.service';
import { CatalogService } from './workspace/services/catalog.service';
import { CodeService } from './workspace/services/code.service';
import { LiveService } from './workspace/services/live.service';
import { ServerService } from './workspace/services/server.service';
import { FilterCatalogService } from './views/services/filter-catalog.service';
import { LayoutCatalogService } from './views/services/layout-catalog.service';
import { StyleProfileService } from './views/services/style-profile.service';
import { DockService } from './shell/services/dock.service';
import { PhysicsService } from './layout/placement/services/physics.service';
import { LayoutService } from './shell/services/layout.service';
import { SceneService } from './scene/services/scene.service';
import { LayoutModeService } from './shell/services/layout-mode.service';
import { DockZone } from './shell/ui/dock-zone';
import { MobileSheet } from './shell/ui/mobile-sheet';
import { GuestBanner } from './workspace/ui/guest-banner';
import { ArchitectureView } from './architecture/ui/architecture-view';
import { SignIn } from './workspace/ui/sign-in';
import { ParseDialog } from './workspace/ui/parse-dialog';
import { GraphCanvas } from './scene/ui/graph-canvas';
import { ContextMenu } from './shell/ui/context-menu';
import { FlatViewPanel } from './architecture/ui/flat-view-panel';
import { SelectionCard } from './scene/ui/selection-card';
import { ActivityBar } from './shell/ui/activity-bar';
import { MenuBar } from './shell/ui/menu-bar';
import { ReportService } from './analysis/services/report.service';
import { ReportDialog } from './analysis/ui/report-dialog';
import { LanguagesDialog } from './workspace/ui/languages-dialog';
import { ServerDialog } from './workspace/ui/server-dialog';
import { StatsDialog } from './analysis/ui/stats-dialog';
import { StatusBar } from './scene/ui/status-bar';
import { TabBar } from './workspace/ui/tab-bar';
import { Toolbox } from './scene/ui/toolbox';
import { ZoomRectangle } from './scene/ui/zoom-rectangle';
import { UserMenu } from './shell/ui/user-menu';

@Component({
  selector: 'cv-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClusterMatrix, 
    UserMenu,
    ActivityBar,
    ArchitectureView,
    DockZone,
    GuestBanner,
    SignIn,
    ParseDialog,
    GraphCanvas,
    SelectionCard, FlatViewPanel,
    ContextMenu,
    MenuBar,
    MobileSheet,
    ReportDialog,
    LanguagesDialog,
    ServerDialog,
    StatsDialog,
    StatusBar,
    TabBar,
    Toolbox,
    ZoomRectangle,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly physics = inject(PhysicsService);
  protected readonly auth = inject(AuthService);
  protected readonly layout = inject(LayoutService);
  protected readonly report = inject(ReportService);
  protected readonly scene = inject(SceneService);
  protected readonly dock = inject(DockService);
  protected readonly mode = inject(LayoutModeService);
  private readonly server = inject(ServerService);
  private readonly catalog = inject(CatalogService);
  private readonly live = inject(LiveService);
  private readonly layouts = inject(LayoutCatalogService);
  private readonly filters = inject(FilterCatalogService);
  private readonly styles = inject(StyleProfileService);

  /** Reads what the space holds, once the server says who is asking. */
  private async load(): Promise<void> {
    await this.auth.refresh();
    if (this.auth.signedOut()) return;
    void this.catalog.refresh();
    for (const catalogue of [this.layouts, this.filters, this.styles]) void catalogue.refresh();
    this.live.reconnect();
  }

  constructor() {
    // selecting a node opens its tab in the bottom zone
    inject(CodeService);
    void this.server.connect();
    this.server.watch();
    // a server reached later (started after the viewer, or at another address) fills the catalogue and brings the live graph back
    effect(() => {
      if (this.server.connections() === 0) return;
      untracked(() => void this.load());
    });
  }
}
