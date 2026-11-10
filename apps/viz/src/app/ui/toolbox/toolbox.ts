import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import type { IconName } from '../../core/util/icon-paths';
import { type NavigationTool, NavigationService } from '../../services/navigation.service';
import { Icon } from '../shell/icon';

interface Tool {
  id: NavigationTool;
  icon: IconName;
  title: string;
}

const TOOLS: readonly Tool[] = [
  { id: 'select', icon: 'select', title: 'Select (Esc): the usual mouse controls, click to pick' },
  { id: 'orbit', icon: 'orbit', title: 'Orbit: drag to turn around the pivot' },
  { id: 'pan', icon: 'pan', title: 'Move: drag to slide the view' },
  { id: 'zoomBox', icon: 'zoomBox', title: 'Zoom on a rectangle: drag a rectangle to fill the view with it' },
  { id: 'pivot', icon: 'pivot', title: 'Pivot: click a node or a point to turn around it' },
];

/** The mouse tools to move in the graph, and the pivot they turn around. */
@Component({
  selector: 'cv-toolbox',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'overlay panel' },
  styles: `
    :host {
      top: 8px;
      left: 8px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      padding: 4px;
    }
    button {
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      padding: 0;
      color: var(--muted);
      background: none;
      border: 1px solid transparent;
      border-radius: 4px;
      cursor: pointer;
    }
    button:hover {
      color: var(--text);
    }
    button.active {
      color: var(--text);
      border-color: var(--accent);
      background: rgba(255, 255, 255, 0.08);
    }
    .separator {
      height: 1px;
      margin: 2px 4px;
      background: var(--border);
    }
  `,
  template: `
    @for (tool of tools; track tool.id) {
      <button type="button" [class.active]="navigation.tool() === tool.id" [title]="tool.title" (click)="navigation.choose(tool.id)">
        <cv-icon [name]="tool.icon" />
      </button>
    }
    <span class="separator"></span>
    <button type="button" [class.active]="navigation.pivotShown()" title="Show the pivot" (click)="navigation.pivotShown.set(!navigation.pivotShown())">
      <cv-icon name="eye" />
    </button>
    <button type="button" title="Fit the whole graph in the view" (click)="navigation.fit()">
      <cv-icon name="fit" />
    </button>
  `,
})
export class Toolbox {
  protected readonly navigation = inject(NavigationService);
  protected readonly tools = TOOLS;
}
