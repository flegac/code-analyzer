import type { CodeGraph, CodeNode } from './code-graph';

/** The domain of the graph of a database's data model, as its `meta.domain` says. */
export const DATA_MODEL = 'data-model';

/** What a graph is a graph of: `null` for code. */
export const domainOf = (graph: Pick<CodeGraph, 'meta'> | null | undefined): string | null => graph?.meta.domain ?? null;

/** Tables and views: what holds columns and what foreign keys join. */
export const isRelation = (node: CodeNode): boolean => node.kind === 'table' || node.kind === 'view';
