import type { EdgeKind, NodeKind } from './graph/code-graph';
import type { Params } from './pipeline/block';
import type { DeepPartial } from './util/deep-merge';
import { type PhysicsConfig, type VisualConfig, freeLayers } from './visual-config';

/**
 * A way of reading the code base, for a given kind of reader: which objects and relations are kept,
 * how they are drawn and laid out. Choosing one sets the pipeline, the type styles and the layout.
 */
export interface Perspective {
  id: string;
  label: string;
  description: string;
  nodeKinds: readonly NodeKind[];
  /** Usage relations kept; none shows the hierarchy alone. */
  edgeKinds: readonly EdgeKind[];
  /** Blocks appended after the kind filters. */
  blocks?: readonly { type: string; params?: Params }[];
  visual?: DeepPartial<VisualConfig>;
  physics?: DeepPartial<PhysicsConfig>;
}

/** What every perspective starts from, so that choosing one never inherits the look of the previous one. */
export const BASE_VISUAL: DeepPartial<VisualConfig> = {
  types: { colorBy: 'type', merge: { data: false, transformations: false, types: false } },
  mesh: { size: null },
  links: { metrics: 'centrality', hierarchy: { isVisible: true }, relation: { isVisible: true } },
};

export const BASE_PHYSICS: DeepPartial<PhysicsConfig> = { layout: 'force', constraints: { sphericalDepth: 1, layerOf: freeLayers() } };

const CONTAINERS: readonly NodeKind[] = ['package', 'module', 'class', 'interface', 'enum'];
const MEMBERS: readonly NodeKind[] = ['field', 'variable', 'constant', 'function', 'method'];

export const PERSPECTIVES: readonly Perspective[] = [
  {
    id: 'data-oriented',
    label: 'Data ⇄ operations',
    description: 'Data-oriented reading: which transformations read and write which data. Data and operations are each drawn alike so the clusters stand out.',
    nodeKinds: MEMBERS,
    edgeKinds: ['reads', 'writes', 'calls'],
    visual: { types: { merge: { data: true, transformations: true } } },
    physics: { constraints: { spherical: true, sphericalDepth: 2, layerOf: { ...freeLayers(), field: 1, variable: 1, constant: 1, function: 2, method: 2 } } },
  },
  {
    id: 'data-clusters',
    label: 'Data clusters (regrouped)',
    description: 'The data used together by the same operations, gathered into proposed groups (the data-oriented regrouping).',
    nodeKinds: MEMBERS,
    edgeKinds: ['reads', 'writes', 'calls'],
    blocks: [{ type: 'dop-regroup' }],
    visual: { types: { merge: { data: true, transformations: true } } },
  },
  {
    id: 'structure',
    label: 'Actual structure',
    description: 'The tree of the code base as it is: folders, files, classes and their members, without any usage link.',
    nodeKinds: [...CONTAINERS, ...MEMBERS],
    edgeKinds: [],
    visual: { links: { hierarchy: { isVisible: true } } },
    physics: { layout: 'radial' },
  },
  {
    id: 'architecture',
    label: 'Architecture',
    description: 'Packages, modules and types with the imports and inheritance between them: the layers and the couplings of the design.',
    nodeKinds: CONTAINERS,
    edgeKinds: ['imports', 'extends', 'implements'],
  },
  {
    id: 'calls',
    label: 'Call graph',
    description: 'Who calls whom: functions and methods, with the types they instantiate.',
    nodeKinds: ['class', 'interface', 'enum', 'function', 'method'],
    edgeKinds: ['calls'],
  },
  {
    id: 'object-model',
    label: 'Object model',
    description: 'Classes, interfaces and enums with their inheritance and the types of their fields: the data model of an object-oriented design.',
    nodeKinds: ['class', 'interface', 'enum', 'field', 'variable', 'constant'],
    edgeKinds: ['type_of', 'extends', 'implements'],
  },
  {
    id: 'coupling',
    label: 'Coupling hotspots',
    description: 'Every relation between modules and types; the most connected ones are drawn larger.',
    nodeKinds: ['module', 'class', 'interface', 'enum'],
    edgeKinds: ['imports', 'calls', 'reads', 'writes', 'extends', 'implements', 'type_of'],
    visual: { mesh: { size: 'centrality' } },
  },
];
