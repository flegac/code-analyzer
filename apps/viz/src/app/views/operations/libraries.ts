import type { CodeGraph } from '../../graph/model/code-graph';
import { keepNodes } from './graph-ops';

/** What to do with the code that is not part of the parsed project: libraries and the standard library. */
export interface LibraryOptions {
  /** Show the libraries the code depends on. */
  include: boolean;
  /** Among them, the standard library of the languages (`os`, `fs`, `std`). */
  standard: boolean;
}

export const DEFAULT_LIBRARIES: LibraryOptions = { include: false, standard: false };

const isStandard = (attrs: Record<string, unknown> | undefined): boolean => attrs?.['libraryKind'] === 'standard';

/** The graph with the libraries the options leave out removed; links to them go with them. */
export function withLibraries(graph: CodeGraph, options: LibraryOptions): CodeGraph {
  if (options.include && options.standard) return graph;
  return keepNodes(graph, (node) => node.origin !== 'external' || (options.include && !isStandard(node.attrs)));
}

export interface LibrarySummary {
  thirdParty: number;
  standard: number;
}

/** How many distinct libraries the code depends on. */
export function summarizeLibraries(graph: CodeGraph): LibrarySummary {
  const thirdParty = new Set<string>();
  const standard = new Set<string>();
  for (const node of graph.nodes) {
    if (node.origin !== 'external') continue;
    const library = node.attrs?.['library'];
    if (typeof library !== 'string') continue;
    (isStandard(node.attrs) ? standard : thirdParty).add(library);
  }
  return { thirdParty: thirdParty.size, standard: standard.size };
}
