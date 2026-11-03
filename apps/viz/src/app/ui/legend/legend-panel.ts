import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { type LegendSection, buildLegend } from '../../core/render/legend';
import { ClusterShellService } from '../../services/cluster-shell.service';
import { GraphService } from '../../services/graph.service';
import { PhysicsService } from '../../services/physics.service';
import { ProblemService } from '../../services/problem.service';
import { VisualService } from '../../services/visual.service';
import { InfoIcon } from '../info/info-icon';
import { PANEL_STYLES } from './panel-styles';

/** What the colours, shapes, sizes and links of the view stand for. What to show is chosen in the configuration. */
@Component({
  selector: 'cv-legend',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <header>
      <strong>Legend</strong>
      <cv-info topic="legend" />
      <button type="button" class="fold" [title]="folded() ? 'Show the legend' : 'Hide the legend'" (click)="folded.set(!folded())">
        {{ folded() ? '▴' : '▾' }}
      </button>
    </header>
    @if (!folded()) {
      <div class="look">
      @if (betweenClustersShown()) {
        <section>
          <h4>Arrows between clusters <cv-info topic="betweenClusters" /></h4>
          <div class="entry"><span class="glyph big"></span><span>A → B: nodes of A use nodes of B</span></div>
          <div class="entry"><span class="glyph big" style="--color: #ff9f43"></span><span>Both clusters are ticked</span></div>
          <div class="note">
            Thickness: uses added up@if (arrows(); as range) {, from {{ range.min }} (thin) to {{ range.max }} (thick) }. Details: ⓘ
          </div>
        </section>
      }
      @for (section of sections(); track section.title) {
        <section>
          @if (section.swatches.length > 0 || section.gradient || section.notes.length > 0) {
            <h4>{{ section.title }}@if (section.gradient) { <cv-info topic="weight" /> }</h4>
          }
          @for (swatch of section.swatches; track swatch.label) {
            <div class="entry">
              <span class="glyph" [class]="'glyph ' + swatch.shape" [style.--color]="swatch.color"></span>
              <span>{{ swatch.label }}</span>
            </div>
          }
          @if (section.gradient; as gradient) {
            <div class="gradient" [style.background]="'linear-gradient(to right, ' + gradient.from + ', ' + gradient.through + ', ' + gradient.to + ')'"></div>
            <div class="scale"><span>{{ gradient.low }}</span><span>{{ gradient.high }}</span></div>
          }
          @for (note of section.notes; track note) {
            <div class="note">{{ note }}</div>
          }
        </section>
      }
      <section>
        <h4>Layers and boundaries</h4>
        @for (line of legend().layers; track line) {
          <div class="note">{{ line }}</div>
        }
        <div class="note">Bubbles: the coloured ones bound the clusters, the white ones the clusters inside them</div>
        <div class="note">Name of a cluster: at the centre of its bubble; its size follows the cluster's</div>
      </section>
      </div>
    }
  `,
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
        width: 21rem;
        max-width: 100%;
        font-size: 0.78rem;
      }
      .look {
        max-height: 13rem;
        overflow-y: auto;
        scrollbar-width: thin;
      }
    `,
  ],
})
export class LegendPanel {
  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly shells = inject(ClusterShellService);
  private readonly problems = inject(ProblemService);

  protected readonly folded = signal(false);

  protected readonly legend = computed(() => {
    const links = this.graphs.links();
    const nodeKinds = new Set<string>();
    for (const node of this.graphs.nodes()) {
      const kind = node.read<string>('kind');
      if (kind !== null) nodeKinds.add(kind);
    }
    return buildLegend({
      visual: this.visual.config(),
      layerOf: this.physics.config().constraints.layerOf,
      nodeKinds,
      edgeKinds: new Set(links.flatMap((link) => (link.label === 'relation' && link.kind ? [link.kind] : []))),
      clusters: this.shells.clusters().map(({ label, color }) => ({ label, color })),
      subProjects: this.physics.systemsKind() === 'project',
      problems: this.problems.enabled() ? { reading: this.problems.notionLabel() } : null,
    });
  });

  protected readonly betweenClustersShown = computed(() => this.visual.config().links.betweenClusters);
  protected readonly arrows = this.shells.arrowRange;
  protected readonly sections = computed((): LegendSection[] => [this.legend().nodes, this.legend().links]);
}
