import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { NODE_KINDS, type NodeKind } from '../../core/graph/code-graph';
import { EDGE_COLORS } from '../../core/render/edge-colors';
import { EDGE_LABELS, type LegendSection, type LegendSwatch, buildLegend } from '../../core/render/legend';
import { styleOf } from '../../core/render/node-style';
import { ClusterShellService } from '../../services/cluster-shell.service';
import { FilterCatalogService } from '../../services/filter-catalog.service';
import { GraphService } from '../../services/graph.service';
import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { ProblemService } from '../../services/problem.service';
import { StyleProfileService } from '../../services/style-profile.service';
import { VisualService } from '../../services/visual.service';
import { HELP, type HelpTopic } from '../../core/help/help-topics';
import { InfoIcon } from '../info/info-icon';

/** The colour of a swatch when the view does not colour by type. */
const NEUTRAL = '#8a94a6';

/** What the colours, shapes and sizes of the view stand for, with the choice of the style that sets them. */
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
      <div class="pickers">
        <label class="picker">
          <span class="head">Placement <cv-info [heading]="help('Placement', layouts, 'placement')" [text]="helpText(layouts, 'placement')" /></span>
          <select title="Where the nodes and clusters stand" (change)="chooseLayout($any($event.target).value)">
          <option value="" [selected]="layouts.applied() === null" disabled>—</option>
          @for (entry of layouts.entries(); track entry.id) {
            <option [value]="entry.id" [selected]="entry.id === layouts.applied()">{{ entry.name }}</option>
          }
          </select>
        </label>
        <label class="picker">
          <span class="head">Filter <cv-info [heading]="help('Filter', filters, 'filter')" [text]="helpText(filters, 'filter')" /></span>
          <select title="What to show of the code" (change)="chooseFilter($any($event.target).value)">
          <option value="" [selected]="filters.applied() === null" disabled>—</option>
          @for (entry of filters.entries(); track entry.id) {
            <option [value]="entry.id" [selected]="entry.id === filters.applied()">{{ entry.name }}</option>
          }
          </select>
        </label>
        <label class="picker">
          <span class="head">Style <cv-info [heading]="help('Style', styles, 'style')" [text]="helpText(styles, 'style')" /></span>
          <select title="Colours, shapes and sizes" (change)="choose($any($event.target).value)">
          <option value="" [selected]="styles.applied() === null" disabled>—</option>
          @for (entry of styles.entries(); track entry.id) {
            <option [value]="entry.id" [selected]="entry.id === styles.applied()">{{ entry.name }}</option>
          }
          </select>
        </label>
      </div>
      <section>
        <h4>Show <cv-info topic="notions" /></h4>
        <div class="group">Nodes</div>
        @for (entry of nodeEntries(); track entry.key) {
          <label class="entry check">
            <input type="checkbox" [checked]="entry.checked" (change)="toggleKind('node-kinds', entry.key)" />
            <span [class]="'glyph ' + entry.swatch.shape" [style.--color]="entry.swatch.color"></span>
            <span>{{ entry.label }}</span>
            <span class="count">{{ entry.count }}</span>
          </label>
        }
        <div class="group">Links</div>
        @for (entry of linkEntries(); track entry.key) {
          <label class="entry check">
            <input type="checkbox" [checked]="entry.checked" (change)="toggleKind('edge-kinds', entry.key)" />
            <span [class]="'glyph ' + entry.swatch.shape" [style.--color]="entry.swatch.color"></span>
            <span>{{ entry.label }}</span>
          </label>
        }
        <label class="entry check" title="Moving dots: a link goes from the code that uses to what it uses (a call: caller to callee; a read or a write: operation to data)">
          <input type="checkbox" [checked]="particlesShown()" (change)="toggleParticles()" />
          <span class="glyph flow"></span>
          <span>Particles (user to used)</span>
          <cv-info topic="particles" />
        </label>
        <label class="entry check" title="The arrows between clusters: all the links from the nodes of one cluster to the nodes of another, added up. The arrowhead shows who uses whom, the thickness how many links. Drawn only when they carry a substantial part of the exchanges, and always for a picked cluster.">
          <input type="checkbox" [checked]="betweenClustersShown()" (change)="toggleBetweenClusters()" />
          <span class="glyph big"></span>
          <span>Arrows between clusters</span>
          <cv-info topic="betweenClusters" />
        </label>
        <label class="entry check">
          <input type="checkbox" [checked]="hierarchyShown()" (change)="toggleHierarchy()" />
          <span class="glyph line" [style.--color]="hierarchyColor()"></span>
          <span>Contains (folder, file, class)</span>
          <cv-info topic="contains" />
        </label>
      </section>
      <div class="look">
      @if (betweenClustersShown()) {
        <section>
          <h4>Arrows between clusters <cv-info topic="betweenClusters" /></h4>
          <div class="entry"><span class="glyph big"></span><span>A → B: nodes of A use nodes of B</span></div>
          <div class="entry"><span class="glyph big" style="--color: #ff9f43"></span><span>Both clusters are ticked</span></div>
          <div class="note">An arrowhead at each end that is used: both heads mean A uses B and B uses A.</div>
          <div class="note">Thickness: the number of uses (calls, reads, writes) from one cluster to the other, added up.</div>
          <div class="note">From the centre of a cluster to the centre of the other. Drawn only when substantial (5 uses or more, and a fifth of a cluster's exchanges); those of the picked cluster always.</div>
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
        <div class="note">Name of a cluster: at the centre of its bubble</div>
      </section>
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: block;
        width: 21rem;
        max-width: 100%;
        font-size: 0.78rem;
      }
      header strong {
        flex: 1;
      }
      .pickers {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.3rem;
        margin-top: 0.35rem;
      }
      .picker {
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
        min-width: 0;
      }
      .picker .head {
        display: flex;
        align-items: center;
        gap: 0.25rem;
        font-size: 0.68rem;
        opacity: 0.65;
      }
      .look {
        height: 15rem;
        overflow-y: auto;
        scrollbar-width: thin;
      }
      .pickers select {
        min-width: 0;
        width: 100%;
        font-size: 0.74rem;
        text-overflow: ellipsis;
      }
      header {
        display: flex;
        align-items: center;
        gap: 0.4rem;
      }
      .fold {
        padding: 0 0.4rem;
      }
      h4 {
        margin: 0.5rem 0 0.2rem;
        font-size: 0.72rem;
        font-weight: 600;
        opacity: 0.7;
      }
      .entry {
        display: flex;
        align-items: center;
        gap: 0.45rem;
        line-height: 1.5;
      }
      .note {
        opacity: 0.75;
        line-height: 1.4;
      }
      .glyph {
        display: inline-block;
        width: 0.8rem;
        height: 0.8rem;
        flex: none;
        background: var(--color);
      }
      .glyph.sphere {
        border-radius: 50%;
      }
      .glyph.diamond {
        transform: rotate(45deg) scale(0.8);
      }
      .glyph.triangle {
        clip-path: polygon(50% 0, 100% 100%, 0 100%);
      }
      .glyph.hexagon {
        clip-path: polygon(25% 5%, 75% 5%, 100% 50%, 75% 95%, 25% 95%, 0 50%);
      }
      .glyph.ring {
        border-radius: 50%;
        background: transparent;
        border: 2px solid var(--color);
        box-sizing: border-box;
      }
      .glyph.flow {
        width: 1.1rem;
        height: 0.2rem;
        align-self: center;
        background: repeating-linear-gradient(90deg, #c8d0e0 0 0.2rem, transparent 0.2rem 0.4rem);
      }
      .glyph.big {
        width: 1.1rem;
        height: 0.35rem;
        align-self: center;
        background: var(--color, #8fb0ff);
      }
      .glyph.line {
        height: 0.2rem;
        width: 1.1rem;
        align-self: center;
      }
      .group {
        margin: 0.35rem 0 0.1rem;
        opacity: 0.6;
      }
      .check {
        cursor: pointer;
      }
      .check input {
        margin: 0;
      }
      .count {
        margin-left: auto;
        opacity: 0.55;
      }
      .gradient {
        height: 0.5rem;
        border-radius: 2px;
        margin: 0.2rem 0 0;
      }
      .scale {
        display: flex;
        justify-content: space-between;
        opacity: 0.75;
      }
    `,
  ],
})
export class LegendPanel {
  protected help(label: string, catalog: { applied(): string | null; entries(): readonly { id: string; name: string }[] }, topic: keyof typeof HELP): string {
    const name = catalog.entries().find((entry) => entry.id === catalog.applied())?.name;
    return name ? `${label}: ${name}` : HELP[topic].title;
  }

  /** What the list is for, then what the picked template says of itself. */
  protected helpText(catalog: { applied(): string | null; entries(): readonly { id: string; description?: string }[] }, topic: keyof typeof HELP): string {
    const topicText: HelpTopic = HELP[topic];
    const description = catalog.entries().find((entry) => entry.id === catalog.applied())?.description;
    return [...topicText.paragraphs, description].filter(Boolean).join(' — ');
  }

  protected readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly shells = inject(ClusterShellService);
  protected readonly styles = inject(StyleProfileService);
  protected readonly layouts = inject(LayoutCatalogService);
  protected readonly pipeline = inject(PipelineService);
  protected readonly filters = inject(FilterCatalogService);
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

  protected readonly nodeEntries = computed(() => {
    const shown = new Set(this.pipeline.shownNodeKinds());
    const { types, mesh } = this.visual.config();
    const byType = types.colorBy === 'type' && mesh.color === null;
    return NODE_KINDS.filter((kind) => this.pipeline.nodeKinds().has(kind)).map((kind) => {
      const style = styleOf(types, kind as NodeKind);
      const swatch: LegendSwatch = byType ? { label: kind, color: style.color, shape: style.shape } : { label: kind, color: NEUTRAL, shape: style.shape };
      return { key: kind, label: kind.charAt(0).toUpperCase() + kind.slice(1), checked: shown.has(kind), count: this.pipeline.nodeKinds().get(kind) ?? 0, swatch };
    });
  });

  protected readonly linkEntries = computed(() => {
    const shown = new Set(this.pipeline.shownEdgeKinds());
    return this.pipeline.edgeKinds().map((kind) => ({
      key: kind,
      label: EDGE_LABELS[kind] ?? kind,
      checked: shown.has(kind),
      swatch: { label: kind, color: EDGE_COLORS[kind] ?? NEUTRAL, shape: 'line' } as LegendSwatch,
    }));
  });

  protected readonly hierarchyShown = computed(() => this.visual.config().links.hierarchy.isVisible);
  protected readonly betweenClustersShown = computed(() => this.visual.config().links.betweenClusters);
  protected readonly particlesShown = computed(() => this.visual.config().links.particles > 0);
  protected readonly hierarchyColor = computed(() => this.visual.config().links.hierarchy.color);

  protected readonly sections = computed((): LegendSection[] => [this.legend().nodes, this.legend().links]);

  constructor() {
    if (!this.styles.loaded()) void this.styles.refresh();
    if (!this.layouts.loaded()) void this.layouts.refresh();
    if (!this.filters.loaded()) void this.filters.refresh();
  }

  protected chooseFilter(id: string): void {
    if (id !== '') void this.filters.load(id);
  }

  /** Picking kinds by hand leaves the template: the filter is no longer the one that was loaded. */
  protected toggleKind(type: 'node-kinds' | 'edge-kinds', kind: string): void {
    this.pipeline.toggleKind(type, kind);
    this.filters.applied.set(null);
  }

  protected toggleBetweenClusters(): void {
    this.visual.patch({ links: { betweenClusters: !this.betweenClustersShown() } });
  }

  protected toggleParticles(): void {
    this.visual.patch({ links: { particles: this.particlesShown() ? 0 : 2 } });
  }

  protected toggleHierarchy(): void {
    this.visual.patch({ links: { hierarchy: { isVisible: !this.hierarchyShown() } } });
    this.filters.applied.set(null);
  }

  protected chooseLayout(id: string): void {
    if (id !== '') void this.layouts.load(id);
  }

  protected choose(id: string): void {
    if (id !== '') void this.styles.load(id);
  }
}
