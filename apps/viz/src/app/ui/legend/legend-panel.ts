import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';

import { type LegendSection, buildLegend } from '../../core/render/legend';
import { ClusterShellService } from '../../services/cluster-shell.service';
import { GraphService } from '../../services/graph.service';
import { PhysicsService } from '../../services/physics.service';
import { StyleProfileService } from '../../services/style-profile.service';
import { VisualService } from '../../services/visual.service';

/** What the colours, shapes and sizes of the view stand for, with the choice of the style that sets them. */
@Component({
  selector: 'cv-legend',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <strong>Legend</strong>
      <select title="Style" [value]="styles.applied() ?? ''" (change)="choose($any($event.target).value)">
        <option value="" disabled>Style…</option>
        @for (entry of styles.entries(); track entry.id) {
          <option [value]="entry.id" [selected]="entry.id === styles.applied()">{{ entry.name }}</option>
        }
      </select>
      <button type="button" class="fold" [title]="folded() ? 'Show the legend' : 'Hide the legend'" (click)="folded.set(!folded())">
        {{ folded() ? '▴' : '▾' }}
      </button>
    </header>
    @if (!folded()) {
      @for (section of sections(); track section.title) {
        <section>
          <h4>{{ section.title }}</h4>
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
        <h4>Spheres</h4>
        @for (line of legend().layers; track line) {
          <div class="note">{{ line }}</div>
        }
        <div class="note">Name of a cluster: at the centre of its sphere</div>
      </section>
    }
  `,
  styles: [
    `
      :host {
        display: block;
        max-width: 17rem;
        font-size: 0.78rem;
      }
      header {
        display: flex;
        align-items: center;
        gap: 0.4rem;
      }
      header select {
        flex: 1;
        min-width: 0;
        font-size: 0.78rem;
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
      .glyph.line {
        height: 0.2rem;
        width: 1.1rem;
        align-self: center;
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
  protected readonly graphs = inject(GraphService);
  private readonly visual = inject(VisualService);
  private readonly physics = inject(PhysicsService);
  private readonly shells = inject(ClusterShellService);
  protected readonly styles = inject(StyleProfileService);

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
      hasHierarchyLinks: links.some((link) => link.label === 'hierarchy'),
      clusters: this.shells.clusters().map(({ label, color }) => ({ label, color })),
      subProjects: this.physics.systemsKind() === 'project',
    });
  });

  protected readonly sections = computed((): LegendSection[] => [this.legend().nodes, this.legend().links]);

  constructor() {
    if (!this.styles.loaded()) void this.styles.refresh();
  }

  protected choose(id: string): void {
    if (id !== '') void this.styles.load(id);
  }
}
