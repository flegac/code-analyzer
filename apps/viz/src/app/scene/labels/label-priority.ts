import type { NodeKind } from '../../graph/model/code-graph';

const KIND_RANK: Record<NodeKind, number> = {
  package: 6,
  module: 5,
  class: 4,
  interface: 4,
  enum: 4,
  function: 3,
  method: 2.5,
  constant: 1.5,
  field: 1.5,
  variable: 1.5,
  symbol: 0.5,
  model: 4,
  service: 4,
  schema: 6,
  table: 4,
  view: 4,
  column: 1.5,
};

/** How much a node deserves a label: containers first, then the well connected, the shallow before the deep. */
export function labelPriority(kind: NodeKind, degree: number, depth: number): number {
  return (KIND_RANK[kind] ?? 0) * 1000 + Math.min(degree, 300) * 2 - depth;
}

/** The `budget` nodes that deserve a label most (all of them when the budget is large enough). */
export function labelled<T extends { priority: number }>(candidates: readonly T[], budget: number): Set<T> {
  if (candidates.length <= budget) return new Set(candidates);
  return new Set([...candidates].sort((a, b) => b.priority - a.priority).slice(0, budget));
}
