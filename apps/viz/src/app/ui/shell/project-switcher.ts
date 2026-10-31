import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { SubProjectService } from '../../services/sub-project.service';

/** Over the graph, when it holds several sub-projects: a button for each, to go there (the arrow keys do too). */
@Component({
  selector: 'cv-project-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host {
      display: flex;
      gap: 4px;
      padding: 4px;
      max-width: 70%;
      overflow-x: auto;
    }
    button {
      padding: 3px 10px;
      white-space: nowrap;
    }
    button.active {
      border-color: var(--accent);
      background: rgba(79, 140, 255, 0.28);
    }
    .count {
      margin-left: 6px;
      color: var(--muted);
    }
  `,
  template: `
    <button type="button" [class.active]="sub.current() === null" title="The whole graph (Space)" (click)="sub.showAll()">All</button>
    @for (project of sub.projects(); track project.index) {
      <button type="button" [class.active]="sub.current() === project.index" [title]="project.label + ' – ← → to move between sub-projects'" (click)="sub.focus(project.index)">
        {{ project.label }}<span class="count">{{ project.nodeCount }}</span>
      </button>
    }
  `,
})
export class ProjectSwitcher {
  protected readonly sub = inject(SubProjectService);
}
