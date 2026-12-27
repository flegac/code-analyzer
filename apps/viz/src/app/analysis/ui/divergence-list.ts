import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { baseName } from '../../architecture/operations/sources';
import { ActionService } from '../../shell/services/actions.service';
import { HighlightService } from '../services/highlight.service';
import { SelectionService } from '../../scene/services/selection.service';

/** The usage groups that are not stored together: where most of each is, and what is elsewhere. */
@Component({
  selector: 'cv-divergence-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `
    :host { display: block; margin-top: 0.4rem; }
    p { margin: 0 0 0.3rem; }
    .groups { max-height: 18rem; overflow: auto; }
    summary { cursor: pointer; }
    button { display: block; width: 100%; padding: 0.1rem 0 0.1rem 1rem; border: 0; background: none; color: inherit; text-align: left; cursor: pointer; }
    button:hover { text-decoration: underline; }
    small { color: var(--muted); }
  `,
  template: `
    @if (highlight.divergence(); as found) {
      <p>{{ found.agreeing }} of {{ found.total }} elements are stored with what they are used with.</p>
      <div class="groups">
        @for (group of found.groups; track group.id) {
          <details>
            <summary [title]="group.home ?? ''">
              @if (group.home; as home) {
                {{ short(home) }}: {{ group.away.length }} of {{ group.size }} elsewhere
              } @else {
                <small>no folder: {{ group.size }} spread</small>
              }
            </summary>
            @for (member of group.away; track member.id) {
              <button type="button" [title]="member.file" (click)="show(member.id)">{{ member.name }} <small>{{ short(member.file) }}</small></button>
            }
          </details>
        }
      </div>
    } @else {
      <p><small>Choose the Structure 3D or the Data oriented view to compare.</small></p>
    }
  `,
})
export class DivergenceList {
  protected readonly highlight = inject(HighlightService);
  private readonly selection = inject(SelectionService);
  private readonly actions = inject(ActionService);

  /** The last two parts of a path: enough to tell folders apart. */
  protected readonly short = (path: string): string => path.split('/').slice(-2).join('/') || baseName(path);

  /** Selects the element and brings the camera to it, which opens the spheres it is in. */
  protected show(id: string): void {
    const target = { kind: 'node' as const, id };
    this.selection.choose(target);
    this.actions.run('node.focus', target);
  }
}
