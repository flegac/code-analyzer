import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { LayoutService } from '../../services/layout.service';
import { SceneService } from '../../services/scene.service';

@Component({
  selector: 'cv-toolbox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <input #folder type="file" webkitdirectory hidden (change)="open($any($event.target).files)" />
    <button type="button" title="Open project" (click)="folder.click()">📂</button>
    <button type="button" title="Catalogue (()" [class.active]="layout.sidePanel() === 'catalog'" (click)="layout.toggleSidePanel('catalog')">📚</button>
    <button type="button" title="Refresh graph data" (click)="scene.refresh()">🔄</button>
    <button type="button" title="Node tabular data (&)" [class.active]="layout.tableVisible()" (click)="layout.toggleTable()">📊</button>
    <hr />
    <button type="button" title="Filter panel (é)" [class.active]="layout.sidePanel() === 'filter'" (click)="layout.toggleSidePanel('filter')">🔍</button>
    <button type="button" title="Settings panel (&quot;)" [class.active]="layout.sidePanel() === 'settings'" (click)="layout.toggleSidePanel('settings')">⚙️</button>
    <button type="button" title="Config panel (')" [class.active]="layout.sidePanel() === 'config'" (click)="layout.toggleSidePanel('config')">🏷️</button>
    <hr />
    <button type="button" title="GL renderer panel" [class.active]="layout.debugVisible()" (click)="layout.toggleDebug()">🐞</button>
  `,
})
export class Toolbox {
  protected readonly layout = inject(LayoutService);
  protected readonly scene = inject(SceneService);

  protected open(files: FileList | null): void {
    if (files?.length) void this.scene.openFolder(files);
  }
}
