import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/code-graph';
import { NAME_SEPARATOR } from '../../graph/data-class';
import { type BlockDefinition, type BlockOutput, booleanParam, listParam, numberParam } from '../block';
import { mergeNodes } from '../graph-ops';
import { type AffinityOptions, DATA_KINDS, OPERATION_KINDS, type Part, type Plan, planOf } from './affinity-plan';
import { cardAttrs } from './cards';
import { usageOf } from './dop-usage';

const TYPE_OPTIONS = ['class', 'interface', 'enum', 'module'];

/** Fields written and never read: they are listed in red, like the unused ones. */
function writeOnlyFields(graph: CodeGraph, exactOnly: boolean): Set<string> {
  const read = new Set<string>();
  const written = new Set<string>();
  for (const edge of graph.edges) {
    if (exactOnly && edge.confidence === 'heuristic') continue;
    if (edge.kind === 'reads') read.add(edge.target);
    else if (edge.kind === 'writes') written.add(edge.target);
  }
  return new Set([...written].filter((id) => !read.has(id)));
}

export interface AffinityResult {
  graph: CodeGraph;
  types: number;
  parts: number;
  unused: number;
  writeOnly: number;
}

/**
 * Looks at each type on its own: its fields used by the same functions stay together, the others are drawn apart as
 * one card each (a function goes with the fields it uses most), and the fields nobody reads go to a red card of their own.
 */
export function splitByAccess(graph: CodeGraph, settings: AffinityOptions, onlySplit = false): AffinityResult {
  const usage = usageOf(graph, settings.writeWeight, settings.exactOnly);
  const indexOfData = new Map(usage.data.map((id, index) => [id, index] as const));
  const children = new Map<string, CodeNode[]>();
  for (const node of graph.nodes) if (node.parent) children.set(node.parent, [...(children.get(node.parent) ?? []), node]);

  const redOnes = writeOnlyFields(graph, settings.exactOnly);
  const worthShowing = (plan: Plan): boolean => !onlySplit || plan.parts.length > 1 || plan.parts.some((part) => part.fields.some((field) => redOnes.has(field.id)));
  const plans: Plan[] = [];
  for (const owner of graph.nodes) {
    if (!settings.typeKinds.has(owner.kind) || owner.origin === 'external') continue;
    const members = children.get(owner.id) ?? [];
    const fields = members.filter((member) => DATA_KINDS.has(member.kind) && indexOfData.has(member.id));
    if (fields.length < settings.minFields) continue;
    const plan = planOf(owner, fields, members.filter((member) => OPERATION_KINDS.has(member.kind)), usage, settings, indexOfData);
    if (plan && worthShowing(plan)) plans.push(plan);
  }
  if (plans.length === 0) return { graph, types: 0, parts: 0, unused: 0, writeOnly: 0 };

  const target = new Map<string, string>();
  const cards = new Map<string, { plan: Plan; part: Part }>();
  for (const plan of plans) {
    target.set(plan.owner.id, plan.main.id);
    for (const part of plan.parts) {
      cards.set(part.id, { plan, part });
      for (const member of [...part.fields, ...part.operations]) target.set(member.id, part.id);
    }
  }

  let unused = 0;
  let writeOnly = 0;
  const merged = mergeNodes(
    graph,
    (node) => target.get(node.id) ?? node.id,
    (id): CodeNode => {
      const { plan, part } = cards.get(id) as { plan: Plan; part: Part };
      const away = part.stereotype === 'unused' ? part.fields : part.fields.filter((field) => redOnes.has(field.id));
      if (part.stereotype === 'unused') unused += part.fields.length;
      else writeOnly += away.length;
      return {
        id,
        kind: plan.owner.kind,
        name: part.title,
        parent: plan.owner.parent ?? null,
        origin: 'internal',
        loc: plan.owner.loc,
        attrs: {
          ...plan.owner.attrs,
          ...cardAttrs(part.title, part.stereotype, part.fields, part.operations, 'declared'),
          dataAway: away.map((field) => field.id).join(NAME_SEPARATOR),
          of: plan.owner.id,
          cohesion: part.cohesion,
          parts: plan.parts.length,
        },
      };
    },
  );

  const sibling = (edge: CodeEdge): boolean => {
    const from = cards.get(edge.source);
    const to = cards.get(edge.target);
    return edge.kind === 'contains' && from !== undefined && to !== undefined && from.plan === to.plan;
  };
  const edges = merged.edges.filter((edge) => !sibling(edge));
  for (const plan of plans) {
    if (!plan.owner.parent) continue;
    for (const part of plan.parts) {
      if (part !== plan.main) edges.push({ source: target.get(plan.owner.parent) ?? plan.owner.parent, target: part.id, kind: 'contains' });
    }
  }
  return { graph: { ...merged, edges }, types: plans.length, parts: cards.size, unused, writeOnly };
}

const fieldAffinity: BlockDefinition = {
  type: 'field-affinity',
  label: 'Type cohesion',
  group: 'transform',
  description:
    'Shows where a type holds unrelated things. Looks at each type alone: fields read or written by the same functions stay together, the others are drawn as separate cards ' +
    '(each function goes with the fields it uses most), and fields nobody uses fill a red card. Fields only ever written are red too. ' +
    'Works on reads/writes links: keep them in the "Edge kinds" filter before it. The per-type counterpart of "Regroup data".',
  defaults: { types: ['class'], onlySplit: true, minFields: 4, minGroup: 2, minSimilarity: 0.2, resolution: 1, writeWeight: 2, exactOnly: true },
  fields: [
    { key: 'types', label: 'Kinds of type looked at', kind: 'multi', options: TYPE_OPTIONS.map((value) => ({ value, label: value })) },
    { key: 'onlySplit', label: 'Only the types that split or hold unused fields', kind: 'boolean' },
    { key: 'minFields', label: 'Fewest fields in a type looked at', kind: 'number', min: 2, max: 50, step: 1 },
    { key: 'minGroup', label: 'Fewest fields in a card (smaller ones are gathered)', kind: 'number', min: 1, max: 10, step: 1 },
    { key: 'minSimilarity', label: 'Minimum similarity', kind: 'number', min: 0, max: 1, step: 0.05 },
    { key: 'resolution', label: 'Resolution (higher: more cards)', kind: 'number', min: 0.2, max: 5, step: 0.1 },
    { key: 'writeWeight', label: 'Write weight (reads = 1)', kind: 'number', min: 1, max: 10, step: 0.5 },
    { key: 'exactOnly', label: 'Exact links only', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const result = splitByAccess(graph, {
      typeKinds: new Set(listParam(params, 'types')),
      minFields: numberParam(params, 'minFields', 4),
      minGroup: numberParam(params, 'minGroup', 2),
      minSimilarity: numberParam(params, 'minSimilarity', 0.2),
      resolution: numberParam(params, 'resolution', 1),
      writeWeight: numberParam(params, 'writeWeight', 2),
      exactOnly: booleanParam(params, 'exactOnly', true),
    }, booleanParam(params, 'onlySplit', true));
    return {
      graph: result.graph,
      info: result.types === 0 ? 'no type to split' : `${result.types} types in ${result.parts} cards · ${result.unused} unused · ${result.writeOnly} write-only`,
    };
  },
};

export const FIELD_AFFINITY_BLOCKS: readonly BlockDefinition[] = [fieldAffinity];
