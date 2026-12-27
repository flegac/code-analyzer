import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, listParam } from '../block';
import { mergeNodes } from '../graph-ops';
import { listing, sizing } from './data-classes';

const DEFAULT_TYPES = ['class', 'interface', 'enum'];
const TYPE_OPTIONS = [...DEFAULT_TYPES, 'module'];
const DEFAULT_DATA = ['field', 'variable', 'constant'];
const DEFAULT_OPERATIONS = ['function', 'method'];

/** What the language calls the declaration of a type: `struct`, `trait`, `class`, `interface`, `enum`, `record`, `table`... */
export function stereotypeOf(node: CodeNode): string {
  const declared = node.attrs?.['declared'];
  if (typeof declared === 'string' && declared !== '') return declared;
  const table = node.attrs?.['sql'];
  if (typeof table === 'string' && table !== '') return table;
  return node.kind;
}

/**
 * Nodes a card takes the room of on a sphere. The disc round a card (half its diagonal) is what its neighbours must
 * clear, and discs do not pack tightly: a long thin card needs more than its own area.
 */
export const occupiedBy = (width: number, height: number): number => Math.max(1, Math.ceil(Math.max(0.5 * width * height, 0.15 * (width * width + height * height))));

const titleOf = (node: CodeNode): string => node.name ?? node.id.split(/::|\//).pop() ?? node.id;

/**
 * Draws every type of the code as a UML card: its name and what the language calls it on top, then its fields, then its
 * methods. The members are gathered into the card, so the graph keeps the types and the links between them: a call
 * between two methods becomes a link between their classes, a field typed with a class an association.
 */
export function cardTypes(
  graph: CodeGraph,
  typeKinds: ReadonlySet<string>,
  dataKinds: ReadonlySet<string>,
  operationKinds: ReadonlySet<string>,
): { graph: CodeGraph; cards: number; gathered: number } {
  const types = new Map(graph.nodes.filter((node) => typeKinds.has(node.kind) && node.origin !== 'external').map((node) => [node.id, node] as const));
  const data = new Map<string, CodeNode[]>();
  const operations = new Map<string, CodeNode[]>();
  let gathered = 0;
  for (const node of graph.nodes) {
    if (node.parent === null || node.parent === undefined || !types.has(node.parent)) continue;
    const into = dataKinds.has(node.kind) ? data : operationKinds.has(node.kind) ? operations : null;
    if (into === null) continue;
    into.set(node.parent, [...(into.get(node.parent) ?? []), node]);
    gathered++;
  }
  // a file is drawn as a card only when it holds data or operations of its own: the others stay plain nodes
  for (const [id, type] of types) if (type.kind === 'module' && !data.has(id) && !operations.has(id)) types.delete(id);
  if (types.size === 0) return { graph, cards: 0, gathered: 0 };

  const merged = mergeNodes(
    graph,
    (node) => (node.parent && types.has(node.parent) && (dataKinds.has(node.kind) || operationKinds.has(node.kind)) ? node.parent : node.id),
    (id) => {
      throw new Error(`type ${id} is gone`);
    },
  );
  const nodes = merged.nodes.map((node): CodeNode => {
    if (!types.has(node.id)) return node;
    const fields = data.get(node.id) ?? [];
    const methods = operations.get(node.id) ?? [];
    const title = titleOf(node);
    const stereotype = stereotypeOf(node);
    const size = sizing(title, stereotype, fields, methods);
    return {
      ...node,
      attrs: {
        ...node.attrs,
        title,
        stereotype,
        displacement: 0,
        ...listing(fields, 'data', 'declared'),
        ...listing(methods, 'operation', 'declared'),
        // a card takes the room of the nodes its area would hold on a sphere, a node being two radii wide, with some air between
        occupies: occupiedBy(Number(size['cardWidth']), Number(size['cardHeight'])),
        ...size,
      },
    };
  });
  return { graph: { ...merged, nodes }, cards: types.size, gathered };
}

const typeCards: BlockDefinition = {
  type: 'type-cards',
  label: 'Type cards',
  group: 'transform',
  description:
    'Draws each class, struct, trait, interface or enum as a UML card: its name and kind on top (as the language declares it), then its fields, ' +
    'then its methods. Fewer nodes to draw: the members are gathered into their type, and the calls and uses between them become links between types.',
  defaults: { types: DEFAULT_TYPES, kinds: DEFAULT_DATA, operations: DEFAULT_OPERATIONS },
  fields: [
    { key: 'types', label: 'Types drawn as cards (a file holding data or operations of its own too)', kind: 'multi', options: TYPE_OPTIONS.map((value) => ({ value, label: value })) },
    { key: 'kinds', label: 'Fields listed', kind: 'multi', options: DEFAULT_DATA.map((value) => ({ value, label: value })) },
    { key: 'operations', label: 'Methods listed', kind: 'multi', options: DEFAULT_OPERATIONS.map((value) => ({ value, label: value })) },
  ],
  apply: (graph, params): BlockOutput => {
    const { graph: result, cards, gathered } = cardTypes(graph, new Set(listParam(params, 'types')), new Set(listParam(params, 'kinds')), new Set(listParam(params, 'operations')));
    return { graph: result, info: cards === 0 ? 'no type to draw' : `${gathered} members in ${cards} cards` };
  },
};

export const TYPE_CARD_BLOCKS: readonly BlockDefinition[] = [typeCards];
