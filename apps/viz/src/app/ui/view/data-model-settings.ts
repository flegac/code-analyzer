import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';

import { DATABASE } from '../../graph/model/domain';
import { booleanParam, listParam, numberParam } from '../../core/pipeline/block';
import { foldableVaultClusters } from '../../core/pipeline/datamodel/vault-fold';
import { REFERENCE_COLORS } from '../../core/render/edge-colors';
import { styleOf } from '../../core/render/node-style';
import { PhysicsService } from '../../services/physics.service';
import { PipelineService } from '../../services/pipeline.service';
import { ProjectService } from '../../services/project.service';
import { VaultFoldService } from '../../services/vault-fold.service';
import { VisualService } from '../../services/visual.service';
import { CheckField } from '../../shared/ui/check-field';
import { SliderField } from '../../shared/ui/slider-field';
import { InfoIcon } from '../../shared/ui/info-icon';
import { PANEL_STYLES } from '../legend/panel-styles';

const CARDS = 'table-cards';
const TYPE_CARDS = 'type-cards';
const GROUPS = 'table-groups';

/** What shapes the view of a data model, in the Configuration panel: the tables shown, the references drawn, how the groups are made and laid out. */
@Component({
  selector: 'cv-data-model-settings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CheckField, InfoIcon, SliderField],
  template: `
    @if (database()) {
    <section>
      <h4>Tables</h4>
      @for (entry of relations(); track entry.kind) {
        <label class="entry check">
          <input type="checkbox" [checked]="entry.checked" (change)="pipeline.toggleKind('node-kinds', entry.kind)" />
          <span [class]="'glyph ' + entry.shape" [style.--color]="entry.color"></span>
          <span>{{ entry.label }}</span>
          <span class="count">{{ entry.count }}</span>
        </label>
      }
      <cv-check label="Column types on the cards" help="columnTypes" [checked]="cards().types" (checkedChange)="pipeline.setParams(cardsBlock, { types: $event })" />
    </section>
    <section>
      <h4>Relations</h4>
      <label class="entry check">
        <input type="checkbox" [checked]="cards().declared" (change)="pipeline.setParams(cardsBlock, { declared: !cards().declared })" />
        <span class="glyph line" [style.--color]="colors.declared"></span>
        <span>Declared foreign keys</span>
        <cv-info topic="declaredKeys" />
        <span class="count">{{ references().declared }}</span>
      </label>
      <label class="entry check">
        <input type="checkbox" [checked]="cards().inferred" (change)="pipeline.setParams(cardsBlock, { inferred: !cards().inferred })" />
        <span class="glyph line" [style.--color]="colors.inferred"></span>
        <span>Read from the column names</span>
        <cv-info topic="inferredKeys" />
        <span class="count">{{ references().inferred }}</span>
      </label>
    </section>
    } @else {
    <section>
      <h4>Cards</h4>
      <label class="entry check">
        <input type="checkbox" [checked]="methods()" (change)="toggleMethods()" />
        <span>Methods on the cards</span>
      </label>
    </section>
    }
    <section>
      <h4>Layout</h4>
      @if (database()) {
      <cv-slider label="Resolution" help="tableGroups" [every]="400" [min]="0.1" [max]="5" [step]="0.1" [value]="groups().resolution" (valueChange)="pipeline.setParams(groupsBlock, { resolution: $event })" />
      <cv-check label="Schemas apart" help="schemasApart" [checked]="groups().bySchema" (checkedChange)="pipeline.setParams(groupsBlock, { bySchema: $event })" />
      }
      <cv-slider label="Link width (px)" help="linkWidth" [min]="1" [max]="6" [step]="0.5" [value]="visual.config().links.width" (valueChange)="visual.patch({ links: { width: $event } })" />
      <cv-slider label="Room between cards" help="tableSpacing" [min]="0.5" [max]="4" [step]="0.1" [value]="physics.config().constraints.nodeSpacing" (valueChange)="physics.patch({ constraints: { nodeSpacing: $event } })" />
      <cv-slider label="Grid step" help="grid" [min]="0" [max]="30" [step]="1" [value]="physics.config().constraints.grid" (valueChange)="physics.patch({ constraints: { grid: $event } })" />
    </section>
    @if (vault()) {
      <section>
        <h4>Vault clusters</h4>
        <cv-check label="Compact hub/link clusters" help="vaultClusters" [checked]="allFolded()" (checkedChange)="foldAll($event)" />
      </section>
    }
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
export class DataModelSettings {
  protected readonly pipeline = inject(PipelineService);
  protected readonly physics = inject(PhysicsService);
  protected readonly visual = inject(VisualService);
  protected readonly folds = inject(VaultFoldService);
  private readonly projects = inject(ProjectService);

  /** The data model of code has neither tables, keys nor schemas. */
  protected readonly database = computed(() => this.projects.domain() === DATABASE);

  protected readonly cardsBlock = CARDS;
  protected readonly groupsBlock = GROUPS;
  protected readonly colors = REFERENCE_COLORS;

  protected readonly methods = computed(() => listParam(this.pipeline.paramsOf(TYPE_CARDS), 'operations').includes('method'));

  /** The methods are kept by the filter and listed by the cards. */
  protected toggleMethods(): void {
    const shown = !this.methods();
    if (this.pipeline.shownNodeKinds().includes('method') !== shown) this.pipeline.toggleKind('node-kinds', 'method');
    this.pipeline.setParams(TYPE_CARDS, { operations: shown ? ['method'] : [] });
  }

  protected readonly cards = computed(() => {
    const params = this.pipeline.paramsOf(CARDS);
    return { types: booleanParam(params, 'types', true), declared: booleanParam(params, 'declared', true), inferred: booleanParam(params, 'inferred', true) };
  });

  protected readonly groups = computed(() => {
    const params = this.pipeline.paramsOf(GROUPS);
    return { resolution: numberParam(params, 'resolution', 1), bySchema: booleanParam(params, 'bySchema', true) };
  });

  /** The checkbox only makes sense where the hub/link clusters are drawn. */
  protected readonly vault = computed(() => this.physics.config().layout === 'vault');

  /** The clusters that can be folded, from the graph before any of them is folded. */
  private readonly clusterKeys = computed(() => [...foldableVaultClusters(this.pipeline.unfolded()?.graph ?? null)]);

  protected readonly allFolded = computed(() => {
    const keys = this.clusterKeys();
    const folded = this.folds.folded();
    return keys.length > 0 && keys.every((key) => folded.has(key));
  });

  protected foldAll(checked: boolean): void {
    this.folds.foldAll(checked ? this.clusterKeys() : []);
  }

  /** The tables and views of the database, and the columns listed in their cards. */
  protected readonly relations = computed(() => {
    const shown = new Set(this.pipeline.shownNodeKinds());
    const { types } = this.visual.config();
    const labels: Record<string, string> = { table: 'Tables', view: 'Views', column: 'Columns (listed in the cards)' };
    return Object.keys(labels)
      .filter((kind) => this.pipeline.nodeKinds().has(kind))
      .map((kind) => {
        const style = styleOf(types, kind as never);
        return { kind, label: labels[kind], checked: shown.has(kind), count: this.pipeline.nodeKinds().get(kind) ?? 0, color: style.color, shape: style.shape };
      });
  });

  /** The references between the columns of the database: declared by it, or read from the names of the columns. */
  protected readonly references = computed(() => {
    const edges = (this.projects.project()?.graph.edges ?? []).filter((edge) => edge.kind === 'references');
    const inferred = edges.filter((edge) => edge.confidence === 'heuristic').length;
    return { declared: edges.length - inferred, inferred };
  });
}
