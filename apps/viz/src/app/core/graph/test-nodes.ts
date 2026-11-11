import type { CodeGraph, CodeNode } from './code-graph';

/** Whether the parser marked the node as a test (a test file, a test function, what a test holds...). */
export const isTestNode = (node: Pick<CodeNode, 'attrs'>): boolean => node.attrs?.['test'] === true;

/** The graph without its tests, and the tests apart; the graph itself, untouched, when it has none. */
export function splitTests(graph: CodeGraph): { rest: CodeGraph; tests: readonly CodeNode[] } {
  const tests = graph.nodes.filter(isTestNode);
  if (tests.length === 0) return { rest: graph, tests };
  const ids = new Set(tests.map((node) => node.id));
  return { rest: { ...graph, nodes: graph.nodes.filter((node) => !ids.has(node.id)), edges: graph.edges.filter((edge) => !ids.has(edge.source) && !ids.has(edge.target)) }, tests };
}
