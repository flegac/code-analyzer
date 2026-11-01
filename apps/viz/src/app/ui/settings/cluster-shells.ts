import { ChangeDetectionStrategy, Component, inject } from '@angular/core';

import { PhysicsService } from '../../services/physics.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';

/** How the clusters are drawn: named, as spheres, and how few nodes make one. They are picked in the Clusters panel. */
@Component({
  selector: 'cv-cluster-shells',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, SliderField],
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
      <p class="muted">
        One link joins two clusters. Pick clusters (the boxes in the Clusters panel, the tick of a name, or Ctrl-click a
        sphere) to see the links between their nodes. Click a sphere or a name to follow it with the camera; Space or Esc
        to get out.
      </p>
    }
  `,
})
export class ClusterShellsSettings {
  protected readonly physics = inject(PhysicsService);
}
