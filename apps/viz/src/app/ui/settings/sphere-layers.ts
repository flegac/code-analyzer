import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { layersByConnectivity, layersByRole } from '../../core/forces/sphere-layers';
import { NODE_KINDS } from '../../core/graph/code-graph';
import { STYLE_LABELS } from '../../core/render/node-style';
import { PhysicsService } from '../../services/physics.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';

/** The concentric spheres of the spherical layout, and which kinds of node are kept on each. */
@Component({
  selector: 'cv-sphere-layers',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, SliderField],
  styles: `
    .layer-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      margin: 3px 0;
    }
  `,
  template: `
    <cv-check label="Cluster boundaries" [checked]="constraints().showSpheres" (checkedChange)="physics.patch({ constraints: { showSpheres: $event } })" />
    <label class="layer-row">
      <span>Spheres for</span>
      <select (change)="physics.patch({ constraints: { systems: $any($event.target).value } })">
        @for (option of systemOptions; track option.value) {
          <option [value]="option.value" [selected]="constraints().systems === option.value">{{ option.label }}</option>
        }
      </select>
    </label>
    <p class="muted">{{ summary() }}</p>
    <cv-slider label="Spheres" [min]="1" [max]="8" [step]="1" [value]="constraints().sphericalDepth" (valueChange)="physics.patch({ constraints: { sphericalDepth: $event } })" />
    <div class="row">
      <button type="button" title="Data inside, operations around it, containers outside" (click)="apply(byRole())">By role</button>
      <button type="button" title="Every kind shared among the spheres, the most connected inside" (click)="apply(byConnectivity())">By connectivity</button>
    </div>
    @for (kind of kinds; track kind) {
      <label class="layer-row">
        <span>{{ labels[kind] }}</span>
        <select (change)="bind(kind, +$any($event.target).value)">
          <option value="0" [selected]="layerOf(kind) === 0">any sphere</option>
          @for (sphere of spheres(); track sphere) {
            <option [value]="sphere" [selected]="layerOf(kind) === sphere">sphere {{ sphere }}{{ sphere === 1 ? ' (inner)' : '' }}</option>
          }
        </select>
      </label>
    }
  `,
})
export class SphereLayers {
  protected readonly physics = inject(PhysicsService);

  protected readonly systemOptions = [
    { value: 'auto', label: 'automatic (the hierarchy, nested)' },
    { value: 'hierarchy', label: 'the hierarchy, nested like a solar system' },
    { value: 'whole', label: 'the whole graph' },
    { value: 'project', label: 'each sub-project' },
    { value: 'cluster', label: 'each cluster (on a global sphere)' },
  ] as const;
  protected readonly summary = computed(() => {
    const count = this.physics.sphereSystems().filter((system) => system.id !== null).length;
    const kind = this.physics.systemsKind();
    if (kind === 'whole') return 'One set of spheres for the whole graph.';
    if (kind === 'hierarchy') return `${this.physics.solarClusters().length} nested spheres (folders, files, classes), the nodes at the centre of each.`;
    return `${count} ${kind === 'project' ? 'sub-projects' : 'clusters'}, each with spheres of its own.`;
  });
  protected readonly kinds = NODE_KINDS;
  protected readonly labels = STYLE_LABELS;
  protected readonly constraints = computed(() => this.physics.config().constraints);
  protected readonly spheres = computed(() => Array.from({ length: this.constraints().sphericalDepth }, (_, index) => index + 1));

  protected layerOf(kind: string): number {
    const layer = this.constraints().layerOf[kind] ?? 0;
    return Math.min(layer, this.constraints().sphericalDepth);
  }

  protected bind(kind: string, sphere: number): void {
    this.physics.patch({ constraints: { layerOf: { [kind]: sphere } } });
  }

  protected byRole() {
    return layersByRole();
  }

  protected byConnectivity() {
    return layersByConnectivity(this.constraints().sphericalDepth);
  }

  protected apply(layout: { depth: number; layerOf: Record<string, number> }): void {
    this.physics.patch({ constraints: { sphericalDepth: layout.depth, layerOf: layout.layerOf } });
  }
}
