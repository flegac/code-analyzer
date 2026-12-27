import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import type { VisualConfig } from '../../core/visual-config';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../../shared/ui/check-field';
import { SliderField } from '../../shared/ui/slider-field';
import { InfoIcon } from '../../shared/ui/info-icon';
import { PANEL_STYLES } from '../legend/panel-styles';

/** How the links are drawn, wherever the view draws links: one shared setting for every view. */
@Component({
  selector: 'cv-link-shape-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, InfoIcon, SliderField],
  template: `
    <section>
      <h4>Link shape <cv-info topic="linkCurves" /></h4>
      <label class="entry">
        <span>Arrows <cv-info topic="curveShape" /></span>
        <select [value]="shape()" (change)="setShape($any($event.target).value)" title="How the links are drawn">
          <option value="straight">Straight</option>
          <option value="orthogonal">Right angles</option>
          <option value="curve">Curves</option>
        </select>
      </label>
      @if (shape() === 'curve') {
        <cv-slider label="Tension" help="curveTension" [min]="0.05" [max]="0.7" [step]="0.05" [value]="curve().tension" (valueChange)="setCurve({ tension: $event })" />
        <cv-slider label="Turn at the cards" help="curvePull" [min]="0" [max]="1.5" [step]="0.05" [value]="curve().pull" (valueChange)="setCurve({ pull: $event })" />
        <cv-slider label="Detour" help="curveDetour" [min]="0" [max]="1.5" [step]="0.05" [value]="curve().detour" (valueChange)="setCurve({ detour: $event })" />
      }
      @if (shape() !== 'straight') {
        <cv-slider label="Merge links to one table" help="curveBundle" [min]="0" [max]="20" [step]="1" [value]="curve().bundle ?? 8" (valueChange)="setCurve({ bundle: $event })" />
      }
      <cv-slider label="Room around the cards" help="curveClearance" [min]="0" [max]="3" [step]="0.1" [value]="curve().clearance" (valueChange)="setCurve({ clearance: $event })" />
      @if (shape() === 'curve') {
        <cv-check label="S-bends (a second control point)" help="curveTwists" [checked]="curve().twists" (checkedChange)="setCurve({ twists: $event })" />
      }
    </section>
  `,
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
        font-size: 0.78rem;
      }
      cv-slider,
      cv-check {
        display: block;
      }
      .entry select {
        margin-left: auto;
        max-width: 9rem;
      }
    `,
  ],
})
export class LinkShapeSettings {
  private readonly visual = inject(VisualService);

  protected readonly curve = computed(() => this.visual.config().links.curve);
  /** Which of the three ways of drawing a link the current settings describe. */
  protected readonly shape = computed(() => {
    const curve = this.curve();
    return curve.straight ? 'straight' : curve.orthogonal ? 'orthogonal' : 'curve';
  });

  protected setCurve(patch: Partial<VisualConfig['links']['curve']>): void {
    this.visual.patch({ links: { curve: patch } });
  }

  protected setShape(shape: string): void {
    if (shape === 'straight') this.setCurve({ straight: true, orthogonal: false });
    else if (shape === 'orthogonal') this.setCurve({ straight: false, orthogonal: true });
    else this.setCurve({ straight: false, orthogonal: false });
  }
}
