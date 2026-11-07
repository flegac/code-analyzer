import type { CodeGraph } from '../graph/code-graph';
const LANGUAGES: Readonly<Record<string, string>> = {
  rs: 'Rust', ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', py: 'Python', java: 'Java', kt: 'Kotlin',
  go: 'Go', c: 'C', h: 'C', cc: 'C++', cpp: 'C++', hpp: 'C++', cs: 'C#', sql: 'SQL', rb: 'Ruby', php: 'PHP', swift: 'Swift',
};

/**
 * The sub-project of every node. A node the parser left without one (a folder holding several projects, a library) joins
 * the project most of its neighbours belong to, so that no node stands outside the blocks; what nothing tells apart goes
 * to the biggest project. Empty when there are fewer than two projects, counting the `known` ones the graph shows no node of.
 */
export function projectsOfNodes(graph: CodeGraph, known: readonly string[] = []): Map<string, string> {
  const own = new Map<string, string>();
  for (const node of graph.nodes) {
    const project = node.attrs?.['project'];
    if (typeof project === 'string') own.set(node.id, project);
  }
  const sizes = new Map<string, number>();
  for (const project of own.values()) sizes.set(project, (sizes.get(project) ?? 0) + 1);
  if (sizes.size === 0 || new Set([...sizes.keys(), ...known]).size < 2) return new Map();

  const biggest = [...sizes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const neighbours = new Map<string, string[]>();
  for (const edge of graph.edges) {
    for (const [from, to] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
      const list = neighbours.get(from);
      if (list) list.push(to);
      else neighbours.set(from, [to]);
    }
  }

  const result = new Map(own);
  const loose = graph.nodes.filter((node) => !own.has(node.id));
  for (let pass = 0; pass < 3 && loose.some((node) => !result.has(node.id)); pass++) {
    const known = new Map(result);
    for (const node of loose) {
      if (result.has(node.id)) continue;
      const votes = new Map<string, number>();
      for (const other of neighbours.get(node.id) ?? []) {
        const project = known.get(other);
        if (project !== undefined) votes.set(project, (votes.get(project) ?? 0) + 1);
      }
      const winner = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (winner) result.set(node.id, winner[0]);
    }
  }
  for (const node of loose) if (!result.has(node.id)) result.set(node.id, biggest);
  return result;
}

/** How much each project uses each other one, over the links that leave a project (`'a\u0000b'` is a using b). */
export function projectUses(graph: CodeGraph, projectOf: ReadonlyMap<string, string>): Map<string, number> {
  const uses = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.kind === 'contains') continue;
    const from = projectOf.get(edge.source);
    const to = projectOf.get(edge.target);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}\u0000${to}`;
    uses.set(key, (uses.get(key) ?? 0) + (edge.count ?? 1));
  }
  return uses;
}

/** The file languages of a project's nodes, the most used first. */
export function languagesOf(graph: CodeGraph, projectOf: ReadonlyMap<string, string>, project: string): string[] {
  const counts = new Map<string, number>();
  for (const node of graph.nodes) {
    const file = node.loc?.file;
    if (!file || projectOf.get(node.id) !== project) continue;
    const language = LANGUAGES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()];
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([language]) => language);
}

/** The frame label of a project: its path, or the end of it when it is long. */
export function blockLabel(project: string): string {
  const parts = project.split('/');
  return project.length <= 28 ? project : parts.slice(-2).join('/');
}

export { captionPieces, layoutCaption } from './project-captions';
export { layerProjects, arrangeBlocks } from './project-arrange';
export type { BlockSize, BlockArrangement } from './project-arrange';
