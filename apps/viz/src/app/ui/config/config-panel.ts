import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { HELP, type HelpTopic } from '../../core/help/help-topics';
import { NODE_KINDS, type NodeKind } from '../../core/graph/code-graph';
import { EDGE_COLORS } from '../../core/render/edge-colors';
import { EDGE_LABELS, type LegendSwatch } from '../../core/render/legend';
import { styleOf } from '../../core/render/node-style';
import { FilterCatalogService } from '../../services/filter-catalog.service';
import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { ProblemService } from '../../services/problem.service';
import { ProjectService } from '../../services/project.service';
import { StyleProfileService } from '../../services/style-profile.service';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../fields/check-field';
import { SliderField } from '../fields/slider-field';
import { InfoIcon } from '../info/info-icon';
import { ProblemsDialog } from '../placement/problems-dialog';
import { PANEL_STYLES } from '../legend/panel-styles';

/** The colour of a swatch when the view does not colour by type. */
const NEUTRAL = '#8a94a6';

/**
 * What to study and what to show: the three readings (placement, filter, style), the kinds of node and of link, and the
 * few settings that shape the whole view. The legend, apart, says what the result stands for.
 */
@Component({
  selector: 'cv-config',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, InfoIcon, ProblemsDialog, SliderField],
  template: `
    <header>
      <strong>Configuration</strong>
      <cv-info topic="config" />
      <button type="button" class="fold" [title]="folded() ? 'Show the configuration' : 'Hide the configuration'" (click)="folded.set(!folded())">
        {{ folded() ? '▾' : '▴' }}
      </button>
    </header>
    @if (explaining()) {
      <cv-problems-dialog (closed)="explaining.set(false)" />
    }
    @if (!folded()) {
      <div class="scroll">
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
            @if (entry.hint) {
              <span class="warn" [title]="entry.hint">!</span>
            }
            <span class="count">{{ entry.count }}</span>
          </label>
        }
        <label class="entry check" title="Moving dots: a link goes from the code that uses to what it uses (a call: caller to callee; a read or a write: operation to data)">
          <input type="checkbox" [checked]="particlesShown()" (change)="toggleParticles()" />
          <span class="glyph flow"></span>
          <span>Particles (user to used)</span>
          <cv-info topic="particles" />
        </label>
        <label class="entry check" title="The links from the nodes of one cluster to the nodes of another, one by one, curved through the middle of the clusters so that those that go the same way run together.">
          <input type="checkbox" [checked]="interClusterShown()" (change)="toggleInterCluster()" />
          <span class="glyph line" style="--color: #8fb0ff"></span>
          <span>Links between clusters</span>
          <cv-info topic="interCluster" />
        </label>
        <label class="entry check" title="The arrows between clusters: all the links from the nodes of one cluster to the nodes of another, added up. The arrowhead shows who uses whom, the thickness how many uses. Drawn only when they carry a substantial part of the exchanges, and always for a picked cluster.">
          <input type="checkbox" [checked]="betweenClustersShown()" (change)="toggleBetweenClusters()" />
          <span class="glyph big"></span>
          <span>Summary arrows between clusters</span>
          <cv-info topic="betweenClusters" />
        </label>
        @if (betweenClustersShown()) {
          <cv-slider label="Arrow threshold" help="arrowThreshold" [min]="0.05" [max]="0.6" [step]="0.05" [value]="arrowShare()" [live]="false" (valueChange)="visual.patch({ links: { betweenMinShare: $event } })" />
        }
        <label class="entry check">
          <input type="checkbox" [checked]="hierarchyShown()" (change)="toggleHierarchy()" />
          <span class="glyph line" [style.--color]="hierarchyColor()"></span>
          <span>Contains (folder, file, class)</span>
          <cv-info topic="contains" />
        </label>
      </section>
        <section>
          <h4>View</h4>
          <cv-slider
            label="Spacing"
            help="spacing"
            [min]="0"
            [max]="20"
            [step]="0.5"
            [value]="constraints().clusterSpacing"
            [live]="false"
            (valueChange)="physics.patch({ constraints: { clusterSpacing: $event } })"
          />
          <cv-slider label="Max nodes (0: no limit)" help="maxNodes" [min]="0" [max]="10000" [step]="100" [value]="pipeline.detail() ?? 0" [live]="false" (valueChange)="pipeline.setMaxNodes($event)" />
          <cv-slider label="Link curves" help="bundling" [min]="0" [max]="1" [step]="0.05" [value]="bundling()" [live]="false" (valueChange)="visual.patch({ links: { bundling: $event } })" />
          <cv-check label="Clusters in a plane (2D)" help="flatClusters" [checked]="constraints().flatClusters" (checkedChange)="physics.patch({ constraints: { flatClusters: $event } })" />
          <div class="inline">
            <cv-check label="Colour by design problems" help="problems" [checked]="problems.enabled()" (checkedChange)="problems.enabled.set($event)" />
            <button type="button" title="How the problems are measured, rule by rule" (click)="explaining.set(true)">Rules…</button>
          </div>
          <cv-check label="Cluster boundaries" help="boundaries" [checked]="constraints().showSpheres" (checkedChange)="physics.patch({ constraints: { showSpheres: $event } })" />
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
      .scroll {
        max-height: calc(100vh - 23rem);
        overflow-y: auto;
        scrollbar-width: thin;
      }
      .warn {
        color: #f4d03f;
        font-weight: 700;
      }
      cv-slider,
      cv-check {
        display: block;
      }
      .inline {
        display: flex;
        align-items: center;
        gap: 0.4rem;
      }
    `,
  ],
})
export class ConfigPanel {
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

  protected readonly visual = inject(VisualService);
  protected readonly physics = inject(PhysicsService);
  protected readonly styles = inject(StyleProfileService);
  protected readonly layouts = inject(LayoutCatalogService);
  protected readonly pipeline = inject(PipelineService);
  protected readonly filters = inject(FilterCatalogService);
  protected readonly problems = inject(ProblemService);
  private readonly projects = inject(ProjectService);

  protected readonly folded = signal(false);
  protected readonly explaining = signal(false);
  protected readonly constraints = computed(() => this.physics.config().constraints);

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

  /** For each kind of link: how many there are, and the kinds of node at their ends. */
  private readonly edgeProfile = computed(() => {
    const graph = this.projects.project()?.graph;
    const profile = new Map<string, { count: number; ends: Set<string>; pairs: Map<string, number> }>();
    if (!graph) return profile;
    const kindOf = new Map(graph.nodes.map((node) => [node.id, node.kind] as const));
    for (const edge of graph.edges) {
      const entry = profile.get(edge.kind) ?? { count: 0, ends: new Set<string>(), pairs: new Map<string, number>() };
      entry.count++;
      const from = kindOf.get(edge.source);
      const to = kindOf.get(edge.target);
      if (from) entry.ends.add(from);
      if (to) entry.ends.add(to);
      if (from && to) entry.pairs.set(`${from}|${to}`, (entry.pairs.get(`${from}|${to}`) ?? 0) + 1);
      profile.set(edge.kind, entry);
    }
    return profile;
  });

  protected readonly linkEntries = computed(() => {
    const shown = new Set(this.pipeline.shownEdgeKinds());
    const shownNodes = new Set(this.pipeline.shownNodeKinds());
    return this.pipeline.edgeKinds().map((kind) => {
      const profile = this.edgeProfile().get(kind);
      // the links that can be drawn: those whose two ends are of a kind that is shown
      const drawable = [...(profile?.pairs ?? [])].reduce((sum, [pair, count]) => sum + (pair.split('|').every((end) => shownNodes.has(end)) ? count : 0), 0);
      const missing = [...(profile?.ends ?? [])].filter((end) => !shownNodes.has(end));
      return {
        key: kind,
        label: EDGE_LABELS[kind] ?? kind,
        checked: shown.has(kind),
        count: drawable,
        hint: drawable === 0 && (profile?.count ?? 0) > 0 ? `These ${profile?.count} links join ${missing.join(', ')} nodes, which are not shown: tick them to see these links` : '',
        swatch: { label: kind, color: EDGE_COLORS[kind] ?? NEUTRAL, shape: 'line' } as LegendSwatch,
      };
    });
  });

  protected readonly interClusterShown = computed(() => this.visual.config().links.interCluster);
  protected readonly arrowShare = computed(() => this.visual.config().links.betweenMinShare);
  protected readonly bundling = computed(() => this.visual.config().links.bundling);
  protected readonly hierarchyShown = computed(() => this.visual.config().links.hierarchy.isVisible);
  protected readonly betweenClustersShown = computed(() => this.visual.config().links.betweenClusters);
  protected readonly particlesShown = computed(() => this.visual.config().links.particles > 0);
  protected readonly hierarchyColor = computed(() => this.visual.config().links.hierarchy.color);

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
    const turningOn = type === 'edge-kinds' && !this.pipeline.shownEdgeKinds().includes(kind);
    this.pipeline.toggleKind(type, kind);
    if (turningOn) this.showEnds(kind);
    this.filters.applied.set(null);
  }

  /** A kind of link needs the nodes at its ends: those hidden are shown with it, so that ticking it draws something. */
  private showEnds(kind: string): void {
    const shown = new Set(this.pipeline.shownNodeKinds());
    for (const end of this.edgeProfile().get(kind)?.ends ?? []) {
      if (!shown.has(end) && this.pipeline.nodeKinds().has(end as NodeKind)) this.pipeline.toggleKind('node-kinds', end);
    }
  }

  protected toggleInterCluster(): void {
    this.visual.patch({ links: { interCluster: !this.interClusterShown() } });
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
