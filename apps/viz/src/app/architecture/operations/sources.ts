/** The source files of a graph, and the file each node stands in. */

import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/model/code-graph';

export interface SourceFiles {
  files: readonly string[];
  /** The file of a node as it is drawn; nothing for a library, a test or a file left out. */
  fileOf(id: string): string | undefined;
  byId: ReadonlyMap<string, CodeNode>;
  /** The path a drawn file has on disk: the two differ for the Rust module of a folder. */
  stored(file: string): string;
}

export const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export const isWithin = (file: string, folder: string): boolean => file === folder || file.startsWith(`${folder}/`);

/** The folders holding the files, at any depth. */
export function foldersOf(files: readonly string[]): string[] {
  return [...new Set(files.flatMap((file) => file.split('/').slice(0, -1).map((_, depth, parts) => parts.slice(0, depth + 1).join('/'))))].sort();
}

/** The nodes of `skip` (the tests) and the libraries are left out. */
export function sourceFilesOf(graph: CodeGraph, skip: ReadonlySet<string> = new Set()): SourceFiles {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const modules = graph.nodes.filter((node) => node.kind === 'module' && node.origin !== 'external' && node.loc?.file);
  // a file is left out when all its modules are: a file with tests written beside its code stays
  const kept = new Set(modules.filter((node) => !skip.has(node.id)).map((node) => node.loc!.file));
  // in Rust, `a.rs` beside the folder `a/` is the module of that folder: it is drawn inside
  const folders = new Set(foldersOf([...kept]));
  const placed = (file: string): string => {
    const stem = file.endsWith('.rs') ? file.slice(0, -3) : '';
    return folders.has(stem) ? `${stem}/${baseName(stem)}.rs` : file;
  };
  const fileOf = (id: string): string | undefined => {
    let node: CodeNode | undefined = byId.get(id);
    for (let depth = 0; node && depth < 20; depth++) {
      if (node.origin === 'external') return undefined;
      if (node.loc?.file) return kept.has(node.loc.file) && !skip.has(id) ? placed(node.loc.file) : undefined;
      node = node.parent ? byId.get(node.parent) : undefined;
    }
    return undefined;
  };
  const onDisk = new Map([...kept].map((file) => [placed(file!), file!] as const));
  return { files: [...onDisk.keys()].sort(), fileOf, byId, stored: (file) => onDisk.get(file) ?? file };
}

/** One entry per pair of files of which the first imports the second; `skip` are nodes whose imports do not count. */
export function sourcesOfImports(graph: CodeGraph, { fileOf }: SourceFiles, skip: ReadonlySet<string> = new Set()): (readonly [string, string])[] {
  const imports = new Map<string, readonly [string, string]>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'imports' || skip.has(edge.source) || skip.has(edge.target)) continue;
    const [from, to] = [fileOf(edge.source), fileOf(edge.target)];
    if (from && to && from !== to) imports.set(`${from}\u0000${to}`, [from, to]);
  }
  return [...imports.values()];
}

/** Members the collections of the languages all have: a guess from such a name says nothing. */
const BUILT_IN_MEMBERS: ReadonlySet<string> = new Set(['length', 'size', 'len']);

/**
 * The uses of the graph that can be trusted: one the parser matched by name alone ('heuristic') between two files is
 * kept only when the first imports the second, else every `.length` would read the one field called so.
 */
export function usesOf(graph: CodeGraph, { fileOf, byId }: SourceFiles): CodeEdge[] {
  const imports = new Set(graph.edges.filter((edge) => edge.kind === 'imports').map((edge) => `${fileOf(edge.source)}\u0000${fileOf(edge.target)}`));
  return graph.edges.filter((edge) => {
    if (edge.kind === 'contains' || edge.kind === 'imports') return false;
    const [from, to] = [fileOf(edge.source), fileOf(edge.target)];
    if (edge.confidence !== 'heuristic') return true;
    return !BUILT_IN_MEMBERS.has(byId.get(edge.target)?.name ?? '') && (from === to || imports.has(`${from}\u0000${to}`));
  });
}
