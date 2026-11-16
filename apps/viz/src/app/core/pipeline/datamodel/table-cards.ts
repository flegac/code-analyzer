import type { AttrValue, CodeGraph, CodeNode } from '../../graph/code-graph';
import { NAME_SEPARATOR, cardSizeInRadii, sectionRows } from '../../graph/data-class';
import { type BlockDefinition, type BlockOutput, booleanParam } from '../block';
import { mergeNodes } from '../graph-ops';
import { occupiedBy } from '../blocks/type-cards';
import { isRelation } from '../../graph/domain';

/** Upper case for what the database declares, lower case for a reference read from the names of the columns. */
const KEY_MARK = { both: 'PF', bothInferred: 'Pf', primary: 'PK', foreign: 'FK', inferred: 'fk', none: '  ' } as const;

const flag = (column: CodeNode, key: string): boolean => column.attrs?.[key] === true;
const position = (column: CodeNode): number => Number(column.attrs?.['position'] ?? 0);

/** How a column reads on the card of its table: its keys, its name, its type, `?` when it may be null. */
export function columnRow(column: CodeNode, showTypes = true): string {
  const primary = flag(column, 'primaryKey');
  const foreign = flag(column, 'foreignKey');
  const inferred = flag(column, 'inferredKey');
  const mark = KEY_MARK[primary && foreign ? (inferred ? 'bothInferred' : 'both') : primary ? 'primary' : foreign ? (inferred ? 'inferred' : 'foreign') : 'none'];
  const type = showTypes && typeof column.attrs?.['type'] === 'string' ? ` ${column.attrs['type']}` : '';
  const nullable = column.attrs?.['nullable'] === true ? '?' : '';
  return `${mark} ${column.name ?? column.id}${type}${nullable}`;
}

/** What a table needs to be drawn as a card listing its columns, keys first. */
export function tableCard(table: CodeNode, columns: readonly CodeNode[], showTypes: boolean): Record<string, AttrValue> {
  const keyed = (column: CodeNode) => (flag(column, 'primaryKey') ? 0 : flag(column, 'foreignKey') ? 1 : 2);
  const ordered = [...columns].sort((a, b) => keyed(a) - keyed(b) || position(a) - position(b));
  const rows = ordered.map((column) => columnRow(column, showTypes));
  const title = table.name ?? table.id;
  const stereotype = String(table.attrs?.['relation'] ?? table.kind);
  const widest = Math.max(stereotype.length + 2, ...rows.slice(0, 40).map((row) => row.length));
  const { width, height } = cardSizeInRadii(widest, [sectionRows(rows.length)], true, title.length);
  return {
    title,
    stereotype,
    displacement: 0,
    ...(rows.length > 0 ? { dataNames: rows.join(NAME_SEPARATOR), dataIds: ordered.map((column) => column.id).join(NAME_SEPARATOR), members: rows.length } : {}),
    cardWidth: +width.toFixed(2),
    cardHeight: +height.toFixed(2),
    occupies: occupiedBy(width, height),
  };
}

/**
 * Draws every table and view as a card listing its columns, the keys first. The columns are gathered into their
 * table, so a foreign key becomes a link from the table that holds it to the table it refers to, counted per column.
 */
export function cardTables(graph: CodeGraph, showTypes = true): { graph: CodeGraph; cards: number } {
  const relations = new Map(graph.nodes.filter(isRelation).map((node) => [node.id, node] as const));
  if (relations.size === 0) return { graph, cards: 0 };
  const columns = new Map<string, CodeNode[]>();
  for (const node of graph.nodes) {
    if (node.kind !== 'column' || !node.parent || !relations.has(node.parent)) continue;
    columns.set(node.parent, [...(columns.get(node.parent) ?? []), node]);
  }
  const merged = mergeNodes(
    graph,
    (node) => (node.kind === 'column' && node.parent && relations.has(node.parent) ? node.parent : node.id),
    (id) => {
      throw new Error(`table ${id} is gone`);
    },
  );
  const nodes = merged.nodes.map((node) => (relations.has(node.id) ? { ...node, attrs: { ...node.attrs, ...tableCard(node, columns.get(node.id) ?? [], showTypes) } } : node));
  return { graph: { ...merged, nodes }, cards: relations.size };
}

const tableCards: BlockDefinition = {
  type: 'table-cards',
  label: 'Tables as cards',
  group: 'transform',
  description:
    'Draws every table and view of a data model as a card listing its columns (PK primary key, FK foreign key, PF both, ' +
    'fk a reference read from the names of the columns, "?" when it may be null). The columns are gathered into their table: a foreign key becomes a link between two tables.',
  defaults: { types: true },
  fields: [{ key: 'types', label: 'Show the types of the columns', kind: 'boolean' }],
  apply: (graph, params): BlockOutput => {
    const result = cardTables(graph, booleanParam(params, 'types', true));
    return { graph: result.graph, info: result.cards === 0 ? 'no table (not a data model)' : `${result.cards} tables and views` };
  },
};

export const TABLE_CARD_BLOCKS: readonly BlockDefinition[] = [tableCards];
