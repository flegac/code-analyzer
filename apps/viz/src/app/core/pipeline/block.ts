import type { CodeGraph } from '../../graph/model/code-graph';

export type ParamValue = number | boolean | string | string[] | Record<string, string[]>;
export type Params = Record<string, ParamValue>;

/** A block as written in a placement or a filter file: its type, its settings and whether it is on (the default). */
export interface BlockSpec {
  type: string;
  params?: Params;
  /** Defaults to true. */
  enabled?: boolean;
}

export interface SelectOption {
  value: string;
  label: string;
}

/** Describes one editable parameter, so the interface can render any block without knowing it. */
export type Field =
  | { key: string; label: string; kind: 'number'; min?: number; max?: number; step?: number }
  | { key: string; label: string; kind: 'boolean' }
  | { key: string; label: string; kind: 'text'; placeholder?: string }
  | { key: string; label: string; kind: 'select'; options: readonly SelectOption[] }
  | { key: string; label: string; kind: 'multi'; options: readonly SelectOption[] }
  | { key: string; label: string; kind: 'patterns'; placeholder?: string };

export type BlockGroup = 'relations' | 'filter' | 'cluster' | 'transform';

/** The two stages of the workflow a block can belong to: choosing the relations, filtering among them. */
export type BlockStage = 'relations' | 'filter';

/** Blocks that change which relations the graph holds, or restructure them, are part of the relations stage. */
export const stageOfGroup = (group: BlockGroup): BlockStage => (group === 'filter' ? 'filter' : 'relations');

export interface BlockDefinition {
  type: string;
  label: string;
  group: BlockGroup;
  description: string;
  defaults: Params;
  fields: readonly Field[];
  apply(graph: CodeGraph, params: Params): CodeGraph | BlockOutput;
}

/** A graph with a one-line summary the interface shows next to the block. */
export interface BlockOutput {
  graph: CodeGraph;
  info: string;
}

/** A block placed in a pipeline: a definition type with its parameters. */
export interface Block {
  id: string;
  type: string;
  enabled: boolean;
  params: Params;
}

export interface StepResult {
  blockId: string;
  nodes: number;
  edges: number;
  /** What the block reports about its work, e.g. `5 clusters`. */
  info?: string;
  /** Set when the block threw; the graph then goes through unchanged. */
  error?: string;
}

export interface PipelineResult {
  graph: CodeGraph;
  steps: StepResult[];
}

export const numberParam = (params: Params, key: string, fallback: number): number => {
  const value = params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
};

export const booleanParam = (params: Params, key: string, fallback = false): boolean => {
  const value = params[key];
  return typeof value === 'boolean' ? value : fallback;
};

export const textParam = (params: Params, key: string, fallback = ''): string => {
  const value = params[key];
  return typeof value === 'string' ? value : fallback;
};

export const listParam = (params: Params, key: string): string[] => {
  const value = params[key];
  return Array.isArray(value) ? value : [];
};

export const groupsParam = (params: Params, key: string): Record<string, string[]> => {
  const value = params[key];
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {};
};
