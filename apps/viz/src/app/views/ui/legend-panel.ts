import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { VAULT_COLORS } from '../../scene/nodes/attribute-colors';
import { CARD_ROLES } from '../../scene/nodes/card-roles';
import { type LegendGradient, type LegendSection, buildLegend } from '../../scene/operations/legend';
import { DATABASE } from '../../graph/model/domain';
import { VAULT_ATTRIBUTE } from '../../graph/model/vault';
import { ProjectService } from '../../workspace/services/project.service';
import { ClusterRelationsService } from '../../layout/clusters/services/cluster-relations.service';
import { GraphService } from '../../graph/services/graph.service';
import { PhysicsService } from '../../layout/placement/services/physics.service';
import { HighlightService } from '../../analysis/services/highlight.service';
import { ProblemService } from '../../analysis/services/problem.service';
import { VisualService } from '../services/visual.service';
import { InfoIcon } from '../../shared/ui/info-icon';
import { PANEL_STYLES } from './panel-styles';

/** What the colours, shapes, sizes and links of the view stand for. What to show is chosen in the configuration. */
@Component({
  selector: 'cv-legend',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InfoIcon],
  template: `
    <h4>Legend <cv-info topic="legend" /></h4>
          <div class="look">
      @if (betweenClustersShown()) {
        <section>
          <h4>Arrows between clusters <cv-info topic="betweenClusters" /></h4>
          <div class="entry"><span class="glyph big"></span><span>A → B: nodes of A use nodes of B</span></div>
          <div class="entry"><span class="glyph big" style="--color: #ff9f43"></span><span>Both clusters are ticked</span></div>
          <div class="note">Pointing at a cluster (or picking it) leaves only its arrows: <span style="color: #ff9f43">orange</span> for what it uses, <span style="color: #4dd0e1">blue</span> for what uses it.</div>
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
            <div class="gradient" [style.background]="gradientCss(gradient)"></div>
            <div class="scale"><span>{{ gradient.low }}</span><span>{{ gradient.high }}</span></div>
          }
          @for (note of section.notes; track note) {
            <div class="note">{{ note }}</div>
          }
        </section>
      }
      @if (cards().length > 0) {
        <section>
          <h4>Cards</h4>
          @for (card of cards(); track card.label) {
            <div class="entry"><span class="glyph" [style.--color]="card.color" style="border-radius: 2px"></span><span>{{ card.label }}</span></div>
          }
        </section>
      }
      <section>
        <h4>{{ dataModel() ? 'Layout' : 'Layers and boundaries' }}</h4>
        @for (line of legend().layers; track line) {
          <div class="note">{{ line }}</div>
        }
        @if (!dataModel() && !physics.flatView()) {
          <div class="note">Bubbles: the coloured ones bound the clusters, the white ones the clusters inside them</div>
          <div class="note">Name of a cluster: at the centre of its bubble; its size follows the cluster's</div>
        }
      </section>
      </div>
    
  `,
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
        font-size: 0.78rem;
      }
    `,
  ],
})
export class LegendPanel {
  private readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  protected readonly physics = inject(PhysicsService);
  private readonly relations = inject(ClusterRelationsService);
  private readonly highlight = inject(HighlightService);
  private readonly problems = inject(ProblemService);
  private readonly projects = inject(ProjectService);

  protected readonly dataModel = computed(() => this.projects.domain() === DATABASE);


  private readonly highlighted = computed(() => {
    const current = this.highlight.current();
    return current ? { name: current.name, low: current.low, high: current.high, description: current.description, links: this.problems.coloursLinks() } : null;
  });

  protected readonly legend = computed(() => {
    const links = this.graphs.links();
    const nodeKinds = new Set<string>();
    let vault = false;
    for (const node of this.graphs.nodes()) {
      const kind = node.read<string>('kind');
      if (kind !== null) nodeKinds.add(kind);
      vault ||= node.read(VAULT_ATTRIBUTE) !== null;
    }
    return buildLegend({
      visual: this.visual.config(),
      layerOf: this.physics.config().constraints.layerOf,
      nodeKinds,
      edgeKinds: new Set(links.flatMap((link) => (link.label === 'relation' && link.kind ? [link.kind] : []))),
      problems: this.highlighted(),
      dataModel: this.dataModel(),
      vault,
    });
  });

  /** The kinds of card the view holds, each with its colour. */
  protected readonly cards = computed(() => {
    const present = new Set(this.graphs.nodes().map((node) => node.read<string>('stereotype')));
    // the vault kinds already have their own section above: do not name them twice
    return Object.entries(CARD_ROLES).filter(([role]) => present.has(role) && !(role in VAULT_COLORS)).map(([, { color, meaning }]) => ({ color, label: meaning }));
  });

  protected readonly betweenClustersShown = computed(() => this.visual.config().links.betweenClusters);
  protected readonly arrows = this.relations.arrowRange;
  protected readonly sections = computed((): LegendSection[] => [this.legend().nodes, this.legend().links]);

  /** The bar of a gradient: every step the clusters can take, when it has more than the two ends. */
  protected gradientCss(gradient: LegendGradient): string {
    return `linear-gradient(to right, ${(gradient.stops ?? [gradient.from, gradient.through, gradient.to]).join(', ')})`;
  }
}
