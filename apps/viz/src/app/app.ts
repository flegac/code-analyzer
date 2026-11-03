import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService } from './services/layout.service';
import { SceneService } from './services/scene.service';
import { ParseDialog } from './ui/catalog/parse-dialog';
import { GraphCanvas } from './ui/canvas/graph-canvas';
import { RendererDebug } from './ui/debug/renderer-debug';
import { ClustersPanel } from './ui/clusters/clusters-panel';
import { ActivityBar } from './ui/shell/activity-bar';
import { MenuBar } from './ui/shell/menu-bar';
import { LegendPanel } from './ui/legend/legend-panel';
import { PlacementBar } from './ui/placement/placement-bar';
import { ProblemsTable } from './ui/problems/problems-table';
import { StatsPanel } from './ui/stats/stats-panel';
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
    RendererDebug,
    StatsPanel,
    LegendPanel,
    PlacementBar,
    ProblemsTable,
    TabBar,
    TableDock,
    WorkflowPanel,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly layout = inject(LayoutService);
  protected readonly scene = inject(SceneService);
}
