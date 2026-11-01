import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { ClusterShellService } from '../../services/cluster-shell.service';
import { PhysicsService } from '../../services/physics.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';

/** The clusters drawn as spheres, and the list to pick one: the camera then turns around it. */
@Component({
  selector: 'cv-cluster-shells',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, SliderField],
  styles: `
    .list {
      display: flex;
      flex-direction: column;
      max-height: 220px;
      overflow: auto;
      border: 1px solid var(--border);
      border-radius: 6px;
    }
    .entry {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 0 0.5rem;
    }
    .pick {
      display: flex;
      flex: 1;
      justify-content: space-between;
      gap: 6px;
      min-width: 0;
      padding: 0.25rem 0;
      border: 0;
      border-radius: 0;
      text-align: left;
      background: transparent;
    }
    .entry:hover {
      background: rgba(255, 255, 255, 0.08);
    }
    .entry.selected {
      background: rgba(79, 140, 255, 0.28);
    }
    .name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
  template: `
    <h4>Clusters</h4>
    <cv-check
      label="Draw the clusters as spheres"
      [checked]="physics.config().showClusters"
      (checkedChange)="physics.patch({ showClusters: $event })"
    />
    <cv-check
      label="Write the name of each cluster over it"
      [checked]="physics.config().showClusterNames"
      (checkedChange)="physics.patch({ showClusterNames: $event })"
    />
    <cv-slider
      label="Fewest nodes in a cluster"
      [min]="2"
      [max]="30"
      [step]="1"
      [value]="physics.config().clusterMinSize"
      (valueChange)="physics.patch({ clusterMinSize: $event })"
    />
    @if (physics.config().showClusters) {
      <p class="muted">One link joins two clusters. Check clusters (Ctrl-click a sphere, or the boxes below) to see the links between their nodes. Click a sphere or a name to follow it with the camera; Space or Esc to get out.</p>
      <div class="list">
        @for (cluster of shells.clusters(); track cluster.key) {
          <div class="entry" [class.selected]="shells.selected() === cluster.key">
            <input type="checkbox" [checked]="shells.checked().has(cluster.key)" title="Show the links between the nodes of the checked clusters" (change)="shells.toggleChecked(cluster.key)" />
            <button type="button" class="pick" (click)="shells.select(cluster.key)">
              <span class="name" [title]="cluster.label">{{ cluster.label }}</span>
              <span class="muted">{{ cluster.size }}</span>
            </button>
          </div>
        } @empty {
          <p class="muted">No cluster yet: group the nodes in the Display settings, or detect communities in the relations.</p>
        }
      </div>
      <div class="row">
        <button type="button" title="Check every cluster: all the links between their nodes are shown" (click)="shells.checkAll()">Check all</button>
        <button type="button" [disabled]="shells.checked().size === 0" (click)="shells.uncheckAll()">Uncheck all</button>
        <button type="button" [disabled]="shells.selected() === null" (click)="shells.showAll()">Whole graph</button>
      </div>
    }
  `,
})
export class ClusterShellsSettings {
  protected readonly physics = inject(PhysicsService);
  protected readonly shells = inject(ClusterShellService);
}
