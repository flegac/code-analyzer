export interface DetailPreset {
  id: string;
  label: string;
  /** Most nodes shown, 0 for no limit. */
  budget: number;
  /** Most links kept for each node, 0 for no limit. */
  linksPerNode: number;
  hint: string;
}

/** How much of the graph to show at once, from a map of the big parts to every node. */
export const DETAIL_PRESETS: readonly DetailPreset[] = [
  { id: 'overview', label: 'Overview', budget: 200, linksPerNode: 6, hint: 'A few hundred nodes and their strongest links: the big parts of the code base' },
  { id: 'balanced', label: 'Balanced', budget: 1500, linksPerNode: 0, hint: 'Some thousand nodes: the biggest parts opened' },
  { id: 'detailed', label: 'Detailed', budget: 5000, linksPerNode: 25, hint: 'Several thousand nodes, the weakest links dropped: slower to lay out' },
  { id: 'everything', label: 'Everything', budget: 0, linksPerNode: 0, hint: 'No limit: heavy on a big code base' },
];

export const DEFAULT_DETAIL = 1500;

/** A graph with more links than this keeps only the strongest ones to start with. */
export const DENSE_LINKS = 30000;
export const DENSE_LINKS_PER_NODE = 25;
