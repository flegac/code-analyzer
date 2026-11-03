import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';

import { LayoutService } from './services/layout.service';
import { SceneService } from './services/scene.service';
import { TabsService } from './services/tabs.service';
import { ParseDialog } from './ui/catalog/parse-dialog';
import { GraphCanvas } from './ui/canvas/graph-canvas';
import { RendererDebug } from './ui/debug/renderer-debug';
import { ClustersPanel } from './ui/clusters/clusters-panel';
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
