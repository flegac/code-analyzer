import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService } from './services/layout.service';
import { SceneService } from './services/scene.service';
import { SubProjectService } from './services/sub-project.service';
import { ParseDialog } from './ui/catalog/parse-dialog';
import { GraphCanvas } from './ui/canvas/graph-canvas';
import { RendererDebug } from './ui/debug/renderer-debug';
import { NavigationPanel } from './ui/navigation/navigation-panel';
import { ActivityBar } from './ui/shell/activity-bar';
import { ProjectSwitcher } from './ui/shell/project-switcher';
import { MenuBar } from './ui/shell/menu-bar';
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
    NavigationPanel,
    ProjectSwitcher,
    RendererDebug,
    StatsPanel,
    TabBar,
    TableDock,
    WorkflowPanel,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly layout = inject(LayoutService);
  protected readonly scene = inject(SceneService);
  protected readonly subProjects = inject(SubProjectService);
}
