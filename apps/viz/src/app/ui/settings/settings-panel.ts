import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, viewChild } from '@angular/core';

import { PhysicsService } from '../../services/physics.service';
import { VisualService } from '../../services/visual.service';
import { ClusterSettings } from './cluster-settings';
import { PhysicsSettings } from './physics-settings';
import { VisualSettings } from './visual-settings';

@Component({
  selector: 'cv-settings-panel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ClusterSettings, PhysicsSettings, VisualSettings],
  template: `
    <button type="button" class="primary" (click)="dialogRef().nativeElement.showModal()">📦 Export config</button>
    <section class="card"><cv-cluster-settings /></section>
    <section class="card"><cv-physics-settings /></section>
    <section class="card"><cv-visual-settings /></section>

    <dialog #dialog class="export-dialog">
      <form method="dialog"><button>Close</button></form>
      <textarea readonly [value]="exported()"></textarea>
    </dialog>
  `,
})
export class SettingsPanel {
  private readonly physics = inject(PhysicsService);
  private readonly visual = inject(VisualService);

  protected readonly dialogRef = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  protected readonly exported = computed(() =>
    JSON.stringify({ physics: this.physics.config(), visuals: this.visual.config() }, null, 2),
  );
}
