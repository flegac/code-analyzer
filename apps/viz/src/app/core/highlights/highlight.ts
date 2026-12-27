import { DATABASE } from '../../graph/model/domain';
import type { LensId } from '../problems/report';

export type MetricId = 'lines' | 'dependencies' | 'dependents' | 'test-reach';

/** Where the weight of a node comes from: the findings of some rules of the audit, or a figure measured on the graph. */
export type Measure = { kind: 'audit'; lens: LensId; codes?: readonly string[] } | { kind: 'metric'; metric: MetricId } | { kind: 'divergence' };

export type HighlightGroup = 'Problems' | 'Metrics' | 'Compare';

/** A way to colour the graph to point at one aspect of the code: every node goes from green (correct) to red (a problem). */
export interface Highlight {
  id: string;
  name: string;
  group: HighlightGroup;
  description: string;
  low: string;
  high: string;
  measure: Measure;
  /** What it colours: code (the default), or a database's data model (`data-model`). */
  domain?: string;
}

const audit = (lens: LensId, codes?: readonly string[]): Measure => ({ kind: 'audit', lens, ...(codes ? { codes } : {}) });
const metric = (id: MetricId): Measure => ({ kind: 'metric', metric: id });

export const HIGHLIGHTS: readonly Highlight[] = [
  {
    id: 'divergence',
    name: 'Structure vs usage',
    group: 'Compare',
    description: 'Compares the folders with the groups the uses make (those of Data oriented). Green: stored in the folder of its group. Red: stored elsewhere. In between: its group has no folder of its own.',
    low: 'as stored',
    high: 'differs',
    measure: { kind: 'divergence' },
  },
  {
    id: 'structure',
    name: 'Structure problems',
    group: 'Problems',
    description: 'Every problem of the structure the audit finds: import cycles, parts that hold too much, deep inheritance, imports against the main direction.',
    low: 'correct',
    high: 'problem',
    measure: audit('structure'),
  },
  {
    id: 'import-cycles',
    name: 'Import cycles',
    group: 'Problems',
    description: 'Files that import one another, directly or through others: none can be understood, tested or changed alone.',
    low: 'no cycle',
    high: 'in a cycle',
    measure: audit('structure', ['ARC001']),
  },
  {
    id: 'oversized',
    name: 'Oversized parts',
    group: 'Problems',
    description: 'Folders, files and types that hold too many members or too many lines.',
    low: 'small',
    high: 'too big',
    measure: audit('structure', ['ARC002', 'ARC006']),
  },
  {
    id: 'wrong-direction',
    name: 'Imports against the grain',
    group: 'Problems',
    description: 'An import from a folder to a folder beside it, when most imports between the two go the other way.',
    low: 'with the grain',
    high: 'against',
    measure: audit('structure', ['ARC005']),
  },
  {
    id: 'import-fan-out',
    name: 'Imports a lot',
    group: 'Problems',
    description: 'Files that import many other files: they know too much of the project.',
    low: 'few imports',
    high: 'many imports',
    measure: audit('structure', ['ARC004']),
  },
  {
    id: 'deep-inheritance',
    name: 'Deep inheritance',
    group: 'Problems',
    description: 'Types that extend a type that extends a type, four levels or more.',
    low: 'shallow',
    high: 'deep',
    measure: audit('structure', ['ARC003']),
  },
  {
    id: 'dead-code',
    name: 'Dead code',
    group: 'Problems',
    description: 'Code nothing uses, or that only unused code uses.',
    low: 'used',
    high: 'dead',
    measure: audit('dead-code'),
  },
  {
    id: 'foreign-writes',
    name: 'Data written from outside',
    group: 'Problems',
    description: 'Fields written by operations of another type in another file: the data of a type is not its own.',
    low: 'kept by its type',
    high: 'written from outside',
    measure: audit('data-oriented'),
  },
  {
    id: 'vault-design',
    name: 'Data Vault design',
    group: 'Problems',
    description:
      'Every way the Data Vault goes against the method: satellites of several parents or of none, links joining fewer than two hubs or other links, hubs with references, satellites without history or with a key of their own, the vault depending on staging or the marts.',
    low: 'by the method',
    high: 'against it',
    measure: audit('data-vault'),
    domain: DATABASE,
  },
  {
    id: 'vault-parents',
    name: 'Satellites and their parents',
    group: 'Problems',
    description: 'A satellite describes one hub or one link: those of several parents (a link not modelled), of none, or with a hash key of their own.',
    low: 'one parent',
    high: 'several or none',
    measure: audit('data-vault', ['DV001', 'DV002', 'DV008']),
    domain: DATABASE,
  },
  {
    id: 'vault-links',
    name: 'Hubs and links',
    group: 'Problems',
    description: 'A link joins two hubs or more, a hub holds a business key only: links of one hub, links on links, hubs with references, references to satellites, hubs nothing describes, hubs and links without key.',
    low: 'by the method',
    high: 'against it',
    measure: audit('data-vault', ['DV003', 'DV004', 'DV005', 'DV006', 'DV009', 'DV011']),
    domain: DATABASE,
  },
  {
    id: 'vault-history',
    name: 'Satellites without history',
    group: 'Problems',
    description: 'A satellite keeps every version of the descriptions: those without a load date, or whose parent key is unique (one row per parent).',
    low: 'keeps history',
    high: 'overwrites',
    measure: audit('data-vault', ['DV007']),
    domain: DATABASE,
  },
  {
    id: 'vault-layers',
    name: 'Layers against the flow',
    group: 'Problems',
    description: 'Tables of the vault referring to staging, landing or the information marts, or the raw vault to the business vault: the vault depends on a layer it feeds.',
    low: 'with the flow',
    high: 'against it',
    measure: audit('data-vault', ['DV010']),
    domain: DATABASE,
  },
  {
    id: 'size',
    name: 'Size (lines)',
    group: 'Metrics',
    description: 'Lines of code of each operation, type and file, against what one reads at a glance.',
    low: 'short',
    high: 'long',
    measure: metric('lines'),
  },
  {
    id: 'dependencies',
    name: 'Dependencies (fan-out)',
    group: 'Metrics',
    description: 'How many other parts of the project each one uses.',
    low: 'few',
    high: 'many',
    measure: metric('dependencies'),
  },
  {
    id: 'dependents',
    name: 'Dependents (fan-in)',
    group: 'Metrics',
    description: 'How many parts use each one: the cost of changing it.',
    low: 'few users',
    high: 'many users',
    measure: metric('dependents'),
  },
  {
    id: 'test-reach',
    name: 'Reached by tests',
    group: 'Metrics',
    description: 'Whether a test calls the code, directly or through what it calls. A static approximation of the coverage.',
    low: 'reached',
    high: 'not reached',
    measure: metric('test-reach'),
  },
];

export const highlightById = (id: string): Highlight | undefined => HIGHLIGHTS.find((highlight) => highlight.id === id);

/** Whether a highlight colours a graph of `domain` (null for code). */
export const highlightFits = (highlight: Highlight, domain: string | null): boolean => (highlight.domain ?? null) === domain;

/**
 * The weight a node is coloured with. A card gathering members away from their classes is as wrong as they are far;
 * every other card says 0 of that, and takes the weight of the highlight.
 */
export const paintedWeight = (displacement: number | null, weight: number | null): number | null => (displacement !== null && displacement > 0 ? displacement : weight);
