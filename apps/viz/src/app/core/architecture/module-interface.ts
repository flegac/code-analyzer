/** What a folder offers to the rest of the code and what it needs from it, told from the uses that cross its border. */

import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { baseName, isWithin, type SourceFiles, usesOf } from './sources';

export interface UsedSymbol {
  id: string;
  name: string;
  kind: CodeNode['kind'];
  file: string;
  /** The folders (or files) outside that use it, or for a need, the files inside that do. */
  users: readonly string[];
}

export interface Neighbour {
  /** The folder or file beside the module, at the level where their paths part. */
  id: string;
  symbols: readonly UsedSymbol[];
}

export interface ModuleInterface {
  /** What of the module is used from outside, the most used first. */
  offered: readonly UsedSymbol[];
  usedBy: readonly Neighbour[];
  dependsOn: readonly Neighbour[];
}

/** The part of `file` that tells it from `module`: their common folders and one more. */
function besides(file: string, module: string): string {
  const [parts, own] = [file.split('/'), module.split('/')];
  let shared = 0;
  while (shared < own.length && parts[shared] === own[shared]) shared++;
  return parts.slice(0, shared + 1).join('/');
}

/** A member is named after the type holding it. */
export function symbolName(node: CodeNode, byId: ReadonlyMap<string, CodeNode>): string {
  const name = node.name ?? baseName(node.id);
  const parent = node.parent ? byId.get(node.parent) : undefined;
  return parent && ['class', 'interface', 'enum'].includes(parent.kind) ? `${parent.name ?? baseName(parent.id)}.${name}` : name;
}

export function interfaceOf(graph: CodeGraph, sources: SourceFiles, module: string): ModuleInterface {
  const { fileOf, byId } = sources;
  type Uses = Map<string, Set<string>>;
  const offered: Uses = new Map();
  const needed: Uses = new Map();
  const users = new Map<string, Set<string>>();
  const needs = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, key: string, value: string): void => {
    map.set(key, (map.get(key) ?? new Set()).add(value));
  };
  // importing a name is using it: much of what a module offers is only ever named in a signature
  for (const edge of [...graph.edges.filter((edge) => edge.kind === 'imports'), ...usesOf(graph, sources)]) {
    const [from, to] = [fileOf(edge.source), fileOf(edge.target)];
    const target = byId.get(edge.target);
    // importing a file says nothing of what is used of it
    if (!from || !to || !target || target.kind === 'module' || target.kind === 'package') continue;
    const [inFrom, inTo] = [isWithin(from, module), isWithin(to, module)];
    if (inFrom === inTo) continue;
    if (inTo) {
      const side = besides(from, module);
      add(offered, edge.target, side);
      add(users, side, edge.target);
    } else {
      const side = besides(to, module);
      add(needed, edge.target, from);
      add(needs, side, edge.target);
    }
  }
  const symbol = (id: string, uses: Uses): UsedSymbol => {
    const node = byId.get(id)!;
    return { id, name: symbolName(node, byId), kind: node.kind, file: fileOf(id)!, users: [...uses.get(id)!].sort() };
  };
  const ordered = (ids: Iterable<string>, uses: Uses): UsedSymbol[] => [...ids].map((id) => symbol(id, uses)).sort((a, b) => b.users.length - a.users.length || a.name.localeCompare(b.name));
  const neighbours = (sides: ReadonlyMap<string, ReadonlySet<string>>, uses: Uses): Neighbour[] =>
    [...sides].map(([id, ids]) => ({ id, symbols: ordered(ids, uses) })).sort((a, b) => b.symbols.length - a.symbols.length || a.id.localeCompare(b.id));
  return { offered: ordered(offered.keys(), offered), usedBy: neighbours(users, offered), dependsOn: neighbours(needs, needed) };
}

/** The folder to show first: the one the rest imports the most, without being most of the code. */
export function mostUsedFolder(folders: readonly string[], files: readonly string[], imports: readonly (readonly [string, string])[]): string | null {
  let best: string | null = null;
  let most = -1;
  for (const folder of folders) {
    if (files.filter((file) => isWithin(file, folder)).length > files.length / 2) continue;
    const count = imports.filter(([from, to]) => isWithin(to, folder) && !isWithin(from, folder)).length;
    if (count > most) [best, most] = [folder, count];
  }
  return best ?? folders[0] ?? null;
}
