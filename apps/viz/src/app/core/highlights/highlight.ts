import type { NotionId } from '../problems/report';

export type MetricId = 'lines' | 'dependencies' | 'dependents' | 'test-reach';

/** Where the weight of a node comes from: the findings of some rules of the audit, or a figure measured on the graph. */
export type Measure = { kind: 'audit'; notion: NotionId; codes?: readonly string[] } | { kind: 'metric'; metric: MetricId };

export type HighlightGroup = 'Problems' | 'Metrics';

/** A way to colour the graph to point at one aspect of the code: every node goes from green (correct) to red (a problem). */
export interface Highlight {
  id: string;
  name: string;
  group: HighlightGroup;
  description: string;
  low: string;
  high: string;
  measure: Measure;
}

const audit = (notion: NotionId, codes?: readonly string[]): Measure => ({ kind: 'audit', notion, ...(codes ? { codes } : {}) });
const metric = (id: MetricId): Measure => ({ kind: 'metric', metric: id });

export const HIGHLIGHTS: readonly Highlight[] = [
  {
    id: 'structure',
    name: 'Structure problems',
    group: 'Problems',
    description: 'Every problem of the structure the audit finds: import cycles, parts that hold too much, deep inheritance, imports against the main direction.',
    low: 'correct',
    high: 'problem',
    measure: audit('hierarchy'),
  },
  {
    id: 'import-cycles',
    name: 'Import cycles',
    group: 'Problems',
    description: 'Files that import one another, directly or through others: none can be understood, tested or changed alone.',
    low: 'no cycle',
    high: 'in a cycle',
    measure: audit('hierarchy', ['ARC001']),
  },
  {
    id: 'oversized',
    name: 'Oversized parts',
    group: 'Problems',
    description: 'Folders, files and types that hold too many members or too many lines.',
    low: 'small',
    high: 'too big',
    measure: audit('hierarchy', ['ARC002', 'ARC006']),
  },
  {
    id: 'wrong-direction',
    name: 'Imports against the grain',
    group: 'Problems',
    description: 'An import from a folder to a folder beside it, when most imports between the two go the other way.',
    low: 'with the grain',
    high: 'against',
    measure: audit('hierarchy', ['ARC005']),
  },
  {
    id: 'import-fan-out',
    name: 'Imports a lot',
    group: 'Problems',
    description: 'Files that import many other files: they know too much of the project.',
    low: 'few imports',
    high: 'many imports',
    measure: audit('hierarchy', ['ARC004']),
  },
  {
    id: 'deep-inheritance',
    name: 'Deep inheritance',
    group: 'Problems',
    description: 'Types that extend a type that extends a type, four levels or more.',
    low: 'shallow',
    high: 'deep',
    measure: audit('hierarchy', ['ARC003']),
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
