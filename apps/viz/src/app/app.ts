import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';

import { GraphService } from './services/graph.service';
import { LayoutService } from './services/layout.service';
import { SceneService } from './services/scene.service';
import { TabsService } from './services/tabs.service';
import { ParseDialog } from './ui/catalog/parse-dialog';
import { GraphCanvas } from './ui/canvas/graph-canvas';
import { ClustersPanel } from './ui/clusters/clusters-panel';
import { ActivityBar } from './ui/shell/activity-bar';
import { MenuBar } from './ui/shell/menu-bar';
import { LegendPanel } from './ui/legend/legend-panel';
import { ConfigPanel } from './ui/config/config-panel';
import { NodeDetails } from './ui/details/node-details';
import { ViewSettings } from './ui/view/view-settings';
import { ProblemsTable } from './ui/problems/problems-table';
import { ReportService } from './services/report.service';
import { ReportDialog } from './ui/report/report-dialog';
import { StatsDialog } from './ui/stats/stats-dialog';
import { StatusBar } from './ui/status/status-bar';
import { TabBar } from './ui/tabs/tab-bar';
import { TableDock } from './ui/table/table-dock';
import { WorkflowPanel } from './ui/workflow/workflow-panel';

@Component({
  selector: 'cv-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ActivityBar,
    ParseDialog,
    GraphCanvas,
    MenuBar,
    ClustersPanel,
    ReportDialog,
    StatsDialog,
    StatusBar,
    LegendPanel,
    ConfigPanel,
    NodeDetails,
    ViewSettings,
    ProblemsTable,
    TabBar,
    TableDock,
    WorkflowPanel,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly layout = inject(LayoutService);
  protected readonly report = inject(ReportService);
  protected readonly scene = inject(SceneService);
  protected readonly graphs = inject(GraphService);
  private readonly tabs = inject(TabsService);

  constructor() {
    // the catalogue is the way in when nothing is open, and gets out of the way once a graph is
    effect(() => {
      const empty = this.tabs.tabs().length === 0;
      untracked(() => {
        if (empty) this.layout.openPanel('catalog');
        else if (this.layout.sidePanel() === 'catalog') this.layout.sidePanel.set(null);
      });
    });
  }
}
