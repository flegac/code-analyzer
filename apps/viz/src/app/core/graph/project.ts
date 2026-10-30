import type { DeepPartial } from '../util/deep-merge';
import type { PhysicsConfig, VisualConfig } from '../visual-config';
import type { AdjacencyGraph } from './graph.model';
import type { FilterConfig } from './graph-filter';

/** label -> (node id -> value) */
export type FeatureMap = Record<string, unknown>;
export type FeatureMaps = Record<string, FeatureMap>;

export interface ProjectConfig {
  relation?: string;
  preset?: string;
  filter?: FilterConfig;
  /** Node data files to load, as `<label>.<number|text>`. */
  nodeValues?: string[];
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

  constructor(
    readonly name: string,
    readonly relation: AdjacencyGraph,
    private readonly features: FeatureMaps = {},
    config: ProjectConfig = {},
  ) {
    const labelsOf = (type: string) =>
      Object.keys(features)
        .map((key) => key.split('.'))
        .filter(([, kind]) => kind === type)
        .map(([label]) => label);

    this.numerics = labelsOf('number');
    this.categories = labelsOf('text');
    this.labels = [...this.categories, ...this.numerics];
    this.filters = config.filter ?? {};
  }

  read(label: string, id: string): unknown {
    const kind = this.numerics.includes(label) ? 'number' : 'text';
    return this.features[`${label}.${kind}`]?.[id] ?? null;
  }
}
