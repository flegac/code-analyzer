import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';

/** The language of the files with each extension, one name for the languages one parser reads. */
const LANGUAGE_OF_EXTENSION: Readonly<Record<string, string>> = {
  rs: 'Rust', py: 'Python', ipynb: 'Python', java: 'Java', sql: 'SQL', psql: 'SQL', pgsql: 'SQL', ddl: 'SQL',
  ts: 'TypeScript', tsx: 'TypeScript', js: 'TypeScript', jsx: 'TypeScript', mjs: 'TypeScript', cjs: 'TypeScript',
  c: 'C++', h: 'C++', cc: 'C++', cpp: 'C++', cxx: 'C++', hpp: 'C++', hh: 'C++',
  glsl: 'GLSL', frag: 'GLSL', vert: 'GLSL', comp: 'GLSL', slang: 'Slang', hlsl: 'Slang',
};

/** A language with fewer nodes than this in a project does not get a block: its nodes stay with the main language. */
export const MIN_LANGUAGE_NODES = 5;

const SEPARATOR = ' · ';

export const languageOfFile = (file: string): string | undefined => LANGUAGE_OF_EXTENSION[file.split('.').pop()?.toLowerCase() ?? ''];

/**
 * Gives every language of a project that has several its own sub-project (`server · Python`, `server · SQL`), so that
 * each is laid out in a block of its own. Relations between languages are drawn as the links between those blocks, but
 * nothing is inferred across languages. A folder, which has no file, goes with the language of most of the files it holds.
 */
export function splitLanguages(graph: CodeGraph): CodeGraph {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const children = new Map<string, CodeNode[]>();
  for (const node of graph.nodes) if (node.parent) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);
  const known = new Map<string, string | null>();
  const tallies = new Map<string, ReadonlyMap<string, number>>();

  /** The files below a node, per language: a folder is as much of a language as the files it holds. */
  const tallyOf = (node: CodeNode): ReadonlyMap<string, number> => {
    const cached = tallies.get(node.id);
    if (cached) return cached;
    tallies.set(node.id, new Map());
    const own = node.loc?.file ? languageOfFile(node.loc.file) : undefined;
    const tally = new Map<string, number>(own ? [[own, 1]] : []);
    for (const child of children.get(node.id) ?? []) {
      for (const [language, count] of tallyOf(child)) tally.set(language, (tally.get(language) ?? 0) + count);
    }
    tallies.set(node.id, tally);
    return tally;
  };
  const dominantOf = (node: CodeNode): string | undefined =>
    [...tallyOf(node)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];

  const languageOf = (node: CodeNode): string | null => {
    const cached = known.get(node.id);
    if (cached !== undefined) return cached;
    known.set(node.id, null);
    const own = node.loc?.file ? languageOfFile(node.loc.file) : undefined;
    const parent = node.parent ? byId.get(node.parent) : undefined;
    const found = own ?? dominantOf(node) ?? (parent ? languageOf(parent) : null);
    known.set(node.id, found);
    return found;
  };

  const counts = new Map<string, Map<string, number>>();
  for (const node of graph.nodes) {
    const project = node.attrs?.['project'];
    const language = languageOf(node);
    if (typeof project !== 'string' || language === null) continue;
    const languages = counts.get(project) ?? new Map<string, number>();
    languages.set(language, (languages.get(language) ?? 0) + 1);
    counts.set(project, languages);
  }

  const blocks = new Map<string, { main: string; own: ReadonlySet<string> }>();
  for (const [project, languages] of counts) {
    const ranked = [...languages].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const own = new Set(ranked.filter(([, count]) => count >= MIN_LANGUAGE_NODES).map(([language]) => language));
    if (own.size >= 2) blocks.set(project, { main: ranked[0][0], own });
  }
  if (blocks.size === 0) return graph;

  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const project = node.attrs?.['project'];
      const split = typeof project === 'string' ? blocks.get(project) : undefined;
      const language = languageOf(node);
      if (!split || language === null) return node;
      const target = split.own.has(language) ? language : split.main;
      return { ...node, attrs: { ...node.attrs, project: `${project}${SEPARATOR}${target}` } };
    }),
  };
}
