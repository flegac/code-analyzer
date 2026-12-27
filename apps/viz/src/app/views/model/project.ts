import type { DeepPartial } from '../../shared/util/deep-merge';
import type { PhysicsConfig, VisualConfig } from './visual-config';
import {
  type CodeGraph,
  type SelectedEdges,
  type Selection,
  defaultSelection,
  featuresOf,
  selectEdges,
} from '../../graph/model/code-graph';
import type { FilterConfig } from '../../graph/operations/graph-filter';

/** label -> (node id -> value) */
export type FeatureMap = Record<string, unknown>;
export type FeatureMaps = Record<string, FeatureMap>;

export interface ProjectConfig {
  /** Graph file to display, without extension (defaults to `graph`). */
  graph?: string;
  preset?: string;
  filter?: FilterConfig;
  /** How the project was last shown. */
  view?: unknown;
}

export interface Preset {
  physics?: DeepPartial<PhysicsConfig>;
  visuals?: DeepPartial<VisualConfig>;
}

export class Project {
  readonly numerics: string[];
  readonly categories: string[];
  readonly labels: string[];
  readonly filters: FilterConfig;
  private readonly features: FeatureMaps;

  constructor(
    readonly name: string,
    readonly graph: CodeGraph,
    private readonly config: ProjectConfig = {},
  ) {
    this.features = featuresOf(graph);
    const labelsOf = (type: string) =>
      Object.keys(this.features)
        .map((key) => key.split('.'))
        .filter(([, kind]) => kind === type)
        .map(([label]) => label);

    this.numerics = labelsOf('number');
    this.categories = labelsOf('text');
    this.labels = [...this.categories, ...this.numerics];
    this.filters = config.filter ?? {};
  }

  /** How the project was last shown, when it was. */
  get view(): unknown {
    return this.config.view;
  }

  /** The same project showing another graph, typically the output of a pipeline. */
  derive(graph: CodeGraph): Project {
    return new Project(this.name, graph, this.config);
  }

  /** What is displayed until the user picks other kinds. */
  defaultSelection(): Selection {
    return defaultSelection(this.graph);
  }

  select(selection: Selection): SelectedEdges {
    return selectEdges(this.graph, selection);
  }

  read(label: string, id: string): unknown {
    const kind = this.numerics.includes(label) ? 'number' : 'text';
    return this.features[`${label}.${kind}`]?.[id] ?? null;
  }
}
