import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { CatalogPanel } from './ui/catalog/catalog-panel';
import { LayoutService } from './services/layout.service';
import { SceneService } from './services/scene.service';
import { GraphCanvas } from './ui/canvas/graph-canvas';
import { ConfigPanel } from './ui/config/config-panel';
import { RendererDebug } from './ui/debug/renderer-debug';
import { FilterPanel } from './ui/filter/filter-panel';
import { NavigationPanel } from './ui/navigation/navigation-panel';
import { SettingsPanel } from './ui/settings/settings-panel';
import { StatsPanel } from './ui/stats/stats-panel';
import { TabBar } from './ui/tabs/tab-bar';
import { TablePanel } from './ui/table/table-panel';
import { Toolbox } from './ui/toolbox/toolbox';

@Component({
  selector: 'cv-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CatalogPanel,
    ConfigPanel,
    FilterPanel,
    GraphCanvas,
    NavigationPanel,
    RendererDebug,
    SettingsPanel,
    StatsPanel,
    TabBar,
    TablePanel,
    Toolbox,
  ],
  templateUrl: './app.html',
})
export class App {
  protected readonly layout = inject(LayoutService);
  protected readonly scene = inject(SceneService);
}
