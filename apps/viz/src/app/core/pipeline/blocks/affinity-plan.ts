import type { CodeNode } from '../../graph/code-graph';
import { pascal, simpleName, tokens } from './dop-naming';
import { homeOf, proposedPartition } from './dop-partition';
import { groupCohesion, similarityGraph, unusedData, type Usage } from './dop-usage';

export const DATA_KINDS = new Set(['field', 'variable', 'constant']);
export const OPERATION_KINDS = new Set(['function', 'method']);

export interface AffinityOptions {
  typeKinds: ReadonlySet<string>;
  minFields: number;
  minGroup: number;
  minSimilarity: number;
  resolution: number;
  writeWeight: number;
  exactOnly: boolean;
}

export interface Part {
  id: string;
  title: string;
  stereotype: 'part' | 'unused';
  fields: CodeNode[];
  operations: CodeNode[];
  cohesion: number;
}

export interface Plan {
  owner: CodeNode;
  parts: Part[];
  main: Part;
}

/** The usage restricted to some data: only the transformations touching them are kept. */
function restrict(usage: Usage, fields: readonly number[], owner: string): Usage {
  const rows = new Map<number, [number, number][]>();
  fields.forEach((field, local) => {
    for (const [transformation, weight] of usage.usedBy[field]) {
      const row = rows.get(transformation) ?? [];
      row.push([local, weight]);
      rows.set(transformation, row);
    }
  });
  const order = [...rows.keys()].sort((a, b) => a - b);
  const uses = order.map((transformation) => rows.get(transformation) ?? []);
  const usedBy = fields.map(() => [] as [number, number][]);
  uses.forEach((row, transformation) => row.forEach(([data, weight]) => usedBy[data].push([transformation, weight])));
  return {
    data: fields.map((field) => usage.data[field]),
    currentGroup: fields.map(() => owner),
    transformations: order.map((transformation) => usage.transformations[transformation]),
    usedBy,
    uses,
  };
}

/** Groups of fields used together; the groups too small to stand alone are gathered in one. */
function groupFields(local: Usage, settings: AffinityOptions): number[] {
  const similarity = similarityGraph(local, settings.minSimilarity);
  const partition = proposedPartition(local, similarity.communities(settings.resolution));
  const unused = new Set(unusedData(local));
  const sizes = new Map<number, number>();
  partition.forEach((group, data) => !unused.has(data) && sizes.set(group, (sizes.get(group) ?? 0) + 1));
  const small = [...sizes].filter(([, size]) => size < settings.minGroup).map(([group]) => group);
  if (small.length < 2) return partition;
  return partition.map((group, data) => (!unused.has(data) && small.includes(group) ? small[0] : group));
}

function partName(fields: readonly CodeNode[]): string {
  const frequency = new Map<string, number>();
  for (const field of fields) for (const word of tokens(simpleName(field.id))) frequency.set(word, (frequency.get(word) ?? 0) + 1);
  const top = [...frequency].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || (a[0] < b[0] ? -1 : 1)).slice(0, 2);
  return pascal(top.map(([word]) => word));
}

export function planOf(owner: CodeNode, fields: CodeNode[], methods: CodeNode[], usage: Usage, settings: AffinityOptions, indexOfData: ReadonlyMap<string, number>): Plan | null {
  const local = restrict(usage, fields.map((field) => indexOfData.get(field.id) as number), owner.id);
  const partition = groupFields(local, settings);
  const unused = new Set(unusedData(local));
  const groups = new Map<number, number[]>();
  partition.forEach((group, data) => groups.set(group, [...(groups.get(group) ?? []), data]));
  const live = [...groups].filter(([, members]) => !members.every((data) => unused.has(data)));
  if (live.length < 2 && live.length === groups.size) return null;

  const ownerName = owner.name ?? simpleName(owner.id);
  const taken = new Set<string>();
  const parts = new Map<number, Part>();
  [...groups].sort((a, b) => b[1].length - a[1].length || a[0] - b[0]).forEach(([group, members], index) => {
    const dead = members.every((data) => unused.has(data));
    const base = `${ownerName} / ${dead ? 'unused' : partName(members.map((data) => fields[data])) || `part ${index + 1}`}`;
    let title = base;
    for (let suffix = 2; taken.has(title); suffix++) title = `${base} ${suffix}`;
    taken.add(title);
    parts.set(group, { id: `${owner.id}#${index + 1}`, title, stereotype: dead ? 'unused' : 'part', fields: members.map((data) => fields[data]), operations: [], cohesion: Math.round(groupCohesion(local, partition, group) * 100) });
  });
  const ordered = [...parts.values()];
  const main = ordered.find((part) => part.stereotype === 'part') ?? ordered[0];
  const transformationOf = new Map(local.transformations.map((id, index) => [id, index] as const));
  for (const method of methods) {
    const index = transformationOf.get(method.id);
    const home = index === undefined ? null : homeOf(local, partition, index);
    (home === null ? main : (parts.get(home) ?? main)).operations.push(method);
  }
  return { owner, parts: ordered, main };
}
