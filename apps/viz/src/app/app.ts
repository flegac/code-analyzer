import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService } from './services/layout.service';
import { SceneService } from './services/scene.service';
import { GraphCanvas } from './ui/canvas/graph-canvas';
import { RendererDebug } from './ui/debug/renderer-debug';
import { NavigationPanel } from './ui/navigation/navigation-panel';
import { StatsPanel } from './ui/stats/stats-panel';
import { TabBar } from './ui/tabs/tab-bar';
import { TablePanel } from './ui/table/table-panel';
import { Toolbox } from './ui/toolbox/toolbox';
import { Breadcrumb } from './ui/workflow/breadcrumb';
import { WorkflowPanel } from './ui/workflow/workflow-panel';

@Component({
  selector: 'cv-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    Breadcrumb,
    GraphCanvas,
    NavigationPanel,
    RendererDebug,
    StatsPanel,
    TabBar,
    TablePanel,
    Toolbox,
    WorkflowPanel,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly layout = inject(LayoutService);
  protected readonly scene = inject(SceneService);
}
