import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { HELP, type HelpTopic } from '../../core/help/help-topics';
import { NODE_KINDS, type NodeKind } from '../../core/graph/code-graph';
import { EDGE_COLORS } from '../../core/render/edge-colors';
import { EDGE_LABELS, type LegendSwatch } from '../../core/render/legend';
import { styleOf } from '../../core/render/node-style';
import { FilterCatalogService } from '../../services/filter-catalog.service';
import { LayoutCatalogService } from '../../services/layout-catalog.service';
import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { ProjectService } from '../../services/project.service';
import { StyleProfileService } from '../../services/style-profile.service';
import { ViewsService } from '../../services/views.service';
import { VisualService } from '../../services/visual.service';
import { SliderField } from '../fields/slider-field';
import { InfoIcon } from '../info/info-icon';
import { PANEL_STYLES } from '../legend/panel-styles';
import { LegendPanel } from '../legend/legend-panel';
import { HighlightPicker } from '../highlight/highlight-picker';
import { ViewSettings } from '../view/view-settings';
import { DataModelSettings } from '../view/data-model-settings';
import { LinkShapeSettings } from '../view/link-shape-settings';
import { DATABASE } from '../../core/graph/domain';
import { isFlatLayout } from '../../core/visual-config';

/** The colour of a swatch when the view does not colour by type. */
const NEUTRAL = '#8a94a6';

/**
 * What to study and what to show: the view (a placement, filter and style set together), the highlight that colours it, the settings that shape the whole view, and the kinds of node and of link. The legend, apart, says what the result stands for.
 */
@Component({
  selector: 'cv-config',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DataModelSettings, HighlightPicker, InfoIcon, LegendPanel, LinkShapeSettings, SliderField, ViewSettings],
  template: `
    <header>
      <strong>Configuration</strong>
      <cv-info topic="config" />
    </header>
          <div class="scroll">
      <div class="pickers">
        <label class="picker">
          <span class="head">View <cv-info [heading]="help('View', layouts, 'placement')" [text]="helpText(layouts, 'placement')" /></span>
          <select title="A way to read the code: where things stand, what is shown and how it looks" (change)="chooseLayout($any($event.target).value)">
          <option value="" [selected]="layouts.applied() === null" disabled>Custom</option>
          @for (entry of views(); track entry.id) {
            <option [value]="entry.id" [selected]="entry.id === layouts.applied()">{{ entry.name }}</option>
          }
          </select>
        </label>
        @if (!physics.drawing()) {
          <cv-highlight-picker />
        }
      </div>
      @if (physics.drawing()) {
        <section>
          @if (testCount() > 0) {
            <label class="entry check">
              <input type="checkbox" [checked]="testsShown()" (change)="toggleTests()" />
              <span>Tests</span>
              <span class="count">{{ testCount() }}</span>
            </label>
          }
          @switch (physics.drawing()) {
            @case ('architecture') {
              <p>A box per folder, its number of files beside its name; what imports stands above what it imports.</p>
              <p>Click a folder to open or close it, an arrow to list its imports. A red arrow is part of a cycle.</p>
              <p>Pick a type, a field or a function in the tree to see its usages: orange writes or calls it, green reads or is called by it.</p>
              <p>Point at a folder in the tree for its Interface button.</p>
            }
            @case ('interface') {
              <p>What the rest of the code uses of a folder, who uses it, and what the folder needs.</p>
              <p>A use the parser guessed from a name alone, without an import, is left out.</p>
              <p>Click a neighbour to keep what it uses, a name to see who uses it.</p>
            }
          }
        </section>
      } @else {
      @if (dataModel()) {
        <cv-data-model-settings />
      } @else {
      <section>
        <cv-view-settings />
      </section>
      <section>
        <h4>Show <cv-info topic="lenses" /></h4>
        <div class="group">Nodes</div>
        @for (entry of nodeEntries(); track entry.key) {
          <label class="entry check">
            <input type="checkbox" [checked]="entry.checked" (change)="toggleKind('node-kinds', entry.key)" />
            <span [class]="'glyph ' + entry.swatch.shape" [style.--color]="entry.swatch.color"></span>
            <span>{{ entry.label }}</span>
            <span class="count">{{ entry.count }}</span>
          </label>
        }
        @if (testCount() > 0) {
          <label class="entry check" title="The tests of the code (files, classes and functions the language plugins recognise as tests), in a colour of their own next to what they use. Unticked, they leave the drawing and nothing else moves.">
            <input type="checkbox" [checked]="testsShown()" (change)="toggleTests()" />
            <span class="glyph sphere" [style.--color]="testColor()"></span>
            <span>Tests</span>
            <span class="count">{{ testCount() }}</span>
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
        <label class="entry check">
          <input type="checkbox" [checked]="hierarchyShown()" (change)="toggleHierarchy()" />
          <span class="glyph line" [style.--color]="hierarchyColor()"></span>
          <span>Contains (folder, file, class)</span>
          <cv-info topic="contains" />
        </label>
      </section>
      }
      <details class="advanced">
        <summary>Advanced</summary>
        @if (!dataModel()) {
          <section>
            <cv-view-settings [advanced]="true" />
        <label class="entry check" title="The links from the nodes of one cluster to the nodes of another, one by one.">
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
          <label class="entry check" title="What many clusters use is gathered apart (Data oriented); its arrows cross everything, so they are left out unless it is pointed at.">
            <input type="checkbox" [checked]="utilityArrowsShown()" (change)="toggleUtilityArrows()" />
            <span>Arrows of the shared utilities</span>
          </label>
          <cv-slider label="Arrow threshold" help="arrowThreshold" [min]="0.05" [max]="0.6" [step]="0.05" [value]="arrowShare()" (valueChange)="visual.patch({ links: { betweenMinShare: $event } })" />
        }
        <label class="entry check" title="The uses between two sub-projects (shown by default), in the colour of their kind; a sub-project never contains another">
          <input type="checkbox" [checked]="crossProjectShown()" (change)="toggleCrossProject()" />
          <span>Links between sub-projects</span>
        </label>
          </section>
        }
        <cv-link-shape-settings />
      </details>
      <section>
        <cv-legend />
      </section>
      }
      </div>
    
  `,
  styles: [
    PANEL_STYLES,
    `
      :host {
        display: block;
        font-size: 0.78rem;
      }
      .advanced > summary {
        cursor: pointer;
        padding: 0.4rem 0;
      }
      .warn {
        color: #f4d03f;
        font-weight: 700;
      }
      cv-slider {
        display: block;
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
  private readonly picker = inject(ViewsService);
  protected readonly filters = inject(FilterCatalogService);
  private readonly projects = inject(ProjectService);


  /** The views made for what the project is a graph of: code, or the data model of a database. */
  // the data-model settings carry the link shape: show them in any view that draws cards and references, not only when
  // the graph happens to be marked as a database
  protected readonly dataModel = computed(() => this.projects.domain() === DATABASE || isFlatLayout(this.physics.config().layout));
  protected readonly views = computed(() => this.layouts.entries().filter((entry) => (entry.domain ?? null) === this.projects.domain()));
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

  protected readonly testCount = computed(() => this.pipeline.testIds().size);
  protected readonly testsShown = computed(() => !this.pipeline.hideTests());
  protected readonly testColor = computed(() => this.visual.config().tests.color);
  protected readonly interClusterShown = computed(() => this.visual.config().links.interCluster);
  protected readonly utilityArrowsShown = computed(() => this.visual.config().links.utilityArrows);
  protected readonly arrowShare = computed(() => this.visual.config().links.betweenMinShare);
  protected readonly hierarchyShown = computed(() => this.visual.config().links.hierarchy.isVisible);
  protected readonly betweenClustersShown = computed(() => this.visual.config().links.betweenClusters);
  protected readonly crossProjectShown = computed(() => this.visual.config().links.crossProject.isVisible);
  protected readonly hierarchyColor = computed(() => this.visual.config().links.hierarchy.color);

  constructor() {
    if (!this.styles.loaded()) void this.styles.refresh();
    if (!this.layouts.loaded()) void this.layouts.refresh();
    if (!this.filters.loaded()) void this.filters.refresh();
  }

  /** Picking kinds by hand leaves the template: the filter is no longer the one that was loaded. */
  protected toggleKind(type: 'node-kinds' | 'edge-kinds', kind: string): void {
    const turningOn = type === 'edge-kinds' && !this.pipeline.shownEdgeKinds().includes(kind);
    const before = this.pipeline.blocks();
    this.pipeline.toggleKind(type, kind);
    if (turningOn) this.showEnds(kind);
    // hiding the links of a kind leaves the filter, and so the layout, as it is
    if (this.pipeline.blocks() !== before) this.filters.applied.set(null);
  }

  /** A kind of link needs the nodes at its ends: those hidden are shown with it, so that ticking it draws something. */
  private showEnds(kind: string): void {
    const shown = new Set(this.pipeline.shownNodeKinds());
    for (const end of this.edgeProfile().get(kind)?.ends ?? []) {
      if (!shown.has(end) && this.pipeline.nodeKinds().has(end as NodeKind)) this.pipeline.toggleKind('node-kinds', end);
    }
  }

  protected toggleTests(): void {
    this.pipeline.hideTests.update((hidden) => !hidden);
    // the drawing of the folders stays the view picked
    if (!this.physics.drawing()) this.filters.applied.set(null);
  }

  protected toggleInterCluster(): void {
    this.visual.patch({ links: { interCluster: !this.interClusterShown() } });
  }

  protected toggleUtilityArrows(): void {
    this.visual.patch({ links: { utilityArrows: !this.utilityArrowsShown() } });
  }

  protected toggleBetweenClusters(): void {
    this.visual.patch({ links: { betweenClusters: !this.betweenClustersShown() } });
  }


  protected toggleHierarchy(): void {
    this.visual.patch({ links: { hierarchy: { isVisible: !this.hierarchyShown() } } });
    this.filters.applied.set(null);
  }

  protected toggleCrossProject(): void {
    this.visual.patch({ links: { crossProject: { isVisible: !this.crossProjectShown() } } });
    this.filters.applied.set(null);
  }

  /** The highlight, apart, colours a view by a problem or a measure. */
  protected async chooseLayout(id: string): Promise<void> {
    if (id !== '') await this.picker.choose(id);
  }
}
