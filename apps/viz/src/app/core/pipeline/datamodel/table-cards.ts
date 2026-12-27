import type { AttrValue, CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { NAME_SEPARATOR, cardSizeInRadii, sectionRows } from '../../../graph/model/data-class';
import { type BlockDefinition, type BlockOutput, booleanParam } from '../block';
import { mergeNodes } from '../graph-ops';
import { occupiedBy } from '../blocks/type-cards';
import { isRelation } from '../../../graph/model/domain';
import { KEY_TARGETS, type TableKey, encodeKeys } from '../../../graph/model/table-keys';

/** Upper case for what the database declares, lower case for a reference read from the names of the columns. */
const KEY_MARK = { both: 'PF', bothInferred: 'Pf', primary: 'PK', foreign: 'FK', inferred: 'fk', none: '  ' } as const;

const flag = (column: CodeNode, key: string): boolean => column.attrs?.[key] === true;
const position = (column: CodeNode): number => Number(column.attrs?.['position'] ?? 0);

/** The short names of the SQL types, as a database lists them in its catalogue (`information_schema`). */
const SHORT_TYPES: Readonly<Record<string, string>> = {
  'character varying': 'varchar',
  character: 'char',
  integer: 'int',
  'timestamp with time zone': 'timestamptz',
  'timestamp without time zone': 'timestamp',
  'time with time zone': 'timetz',
  'time without time zone': 'time',
  'double precision': 'double',
  boolean: 'bool',
  'bit varying': 'varbit',
};

/** A SQL type as a card shows it: its usual short name (`varchar`, `timestamptz`…), its length kept. */
export function shortType(type: string): string {
  const lower = type.trim().toLowerCase();
  const sized = /^(.*?)\s*(\(.*\))\s*(.*)$/.exec(lower);
  // "character varying(255)", "timestamp(3) with time zone": the size goes after the short name
  const name = sized ? `${sized[1]}${sized[3] ? ` ${sized[3]}` : ''}` : lower;
  return `${SHORT_TYPES[name] ?? name}${sized ? sized[2] : ''}`;
}

/** The longest name a card lines the types up after: a longer one pushes its type further. */
const ALIGNED_NAME = 28;

/**
 * How a column reads on the card of its table: its keys, its name, its type (lined up after the names, `nameWidth`
 * wide), `null` when it may be empty.
 */
export function columnRow(column: CodeNode, showTypes = true, nameWidth = 0): string {
  const primary = flag(column, 'primaryKey');
  const foreign = flag(column, 'foreignKey');
  const inferred = flag(column, 'inferredKey');
  const mark = KEY_MARK[primary && foreign ? (inferred ? 'bothInferred' : 'both') : primary ? 'primary' : foreign ? (inferred ? 'inferred' : 'foreign') : 'none'];
  const name = column.name ?? column.id;
  if (!showTypes) return `${mark} ${name}`;
  const type = typeof column.attrs?.['type'] === 'string' ? shortType(column.attrs['type']) : '';
  const nullable = column.attrs?.['nullable'] === true ? ' null' : '';
  return `${mark} ${name.padEnd(Math.min(nameWidth, ALIGNED_NAME))} ${type}${nullable}`.trimEnd();
}

/** What a table needs to be drawn as a card listing its columns, keys first. */
export function tableCard(table: CodeNode, columns: readonly CodeNode[], showTypes: boolean): Record<string, AttrValue> {
  const keyed = (column: CodeNode) => (flag(column, 'primaryKey') ? 0 : flag(column, 'foreignKey') ? 1 : 2);
  const ordered = [...columns].sort((a, b) => keyed(a) - keyed(b) || position(a) - position(b));
  const nameWidth = Math.max(0, ...ordered.map((column) => (column.name ?? column.id).length));
  const rows = ordered.map((column) => columnRow(column, showTypes, nameWidth));
  // the card is as wide with the types as without: showing them only fills it
  const typed = showTypes ? rows : ordered.map((column) => columnRow(column, true, nameWidth));
  const title = table.name ?? table.id;
  const stereotype = String(table.attrs?.['relation'] ?? table.kind);
  const widest = Math.max(stereotype.length + 2, ...typed.slice(0, 40).map((row) => row.length));
  const { width, height } = cardSizeInRadii(widest, [sectionRows(rows.length)], true, title.length);
  return {
    title,
    stereotype,
    ...(rows.length > 0 ? { dataNames: rows.join(NAME_SEPARATOR), dataIds: ordered.map((column) => column.id).join(NAME_SEPARATOR), members: rows.length } : {}),
    cardWidth: +width.toFixed(2),
    cardHeight: +height.toFixed(2),
    occupies: occupiedBy(width, height),
  };
}

/** Which references are drawn: those the database declares, those read from the names of the columns. */
export interface ReferenceKinds {
  declared: boolean;
  inferred: boolean;
}

const isInferred = (edge: CodeEdge): boolean => edge.confidence === 'heuristic';

/** The keys each table holds, from the references between columns: one per table referred to, its columns in order. */
export function keysOfTables(graph: CodeGraph, relations: ReadonlyMap<string, CodeNode>): Map<string, TableKey[]> {
  const parentOf = new Map(graph.nodes.map((node) => [node.id, node.parent] as const));
  const keys = new Map<string, Map<string, { columns: string[]; inferred: boolean }>>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'references') continue;
    const [holder, target] = [parentOf.get(edge.source), parentOf.get(edge.target)];
    if (!holder || !target || !relations.has(holder) || !relations.has(target)) continue;
    const towards = keys.get(holder) ?? new Map<string, { columns: string[]; inferred: boolean }>();
    const key = towards.get(target) ?? { columns: [], inferred: true };
    if (!key.columns.includes(edge.source)) key.columns.push(edge.source);
    key.inferred &&= isInferred(edge);
    towards.set(target, key);
    keys.set(holder, towards);
  }
  return new Map([...keys].map(([holder, towards]) => [holder, [...towards].map(([target, key]) => ({ target, ...key }))] as const));
}

/**
 * Draws every table and view as a card listing its columns, the keys first. The columns are gathered into their
 * table, so a foreign key becomes a link from the table that holds it to the table it refers to, counted per column;
 * the card keeps which of its columns leads to which table, for the link to start from the row of its key.
 */
export function cardTables(graph: CodeGraph, showTypes = true, kinds: ReferenceKinds = { declared: true, inferred: true }): { graph: CodeGraph; cards: number } {
  const relations = new Map(graph.nodes.filter(isRelation).map((node) => [node.id, node] as const));
  if (relations.size === 0) return { graph, cards: 0 };
  const kept: CodeGraph = { ...graph, edges: graph.edges.filter((edge) => edge.kind !== 'references' || (isInferred(edge) ? kinds.inferred : kinds.declared)) };
  const keys = keysOfTables(kept, relations);
  const columns = new Map<string, CodeNode[]>();
  for (const node of kept.nodes) {
    if (node.kind !== 'column' || !node.parent || !relations.has(node.parent)) continue;
    columns.set(node.parent, [...(columns.get(node.parent) ?? []), node]);
  }
  const merged = mergeNodes(
    kept,
    (node) => (node.kind === 'column' && node.parent && relations.has(node.parent) ? node.parent : node.id),
    (id) => {
      throw new Error(`table ${id} is gone`);
    },
  );
  const nodes = merged.nodes.map((node) => {
    if (!relations.has(node.id)) return node;
    const held = keys.get(node.id) ?? [];
    return { ...node, attrs: { ...node.attrs, ...tableCard(node, columns.get(node.id) ?? [], showTypes), ...(held.length > 0 ? { [KEY_TARGETS]: encodeKeys(held) } : {}) } };
  });
  return { graph: { ...merged, nodes }, cards: relations.size };
}

const tableCards: BlockDefinition = {
  type: 'table-cards',
  label: 'Tables as cards',
  group: 'transform',
  description:
    'Draws every table and view of a data model as a card listing its columns (PK primary key, FK foreign key, PF both, ' +
    'fk a reference read from the names of the columns, "?" when it may be null). The columns are gathered into their table: ' +
    'a foreign key becomes a link from the row of its column to the table it refers to.',
  defaults: { types: true, declared: true, inferred: true },
  fields: [
    { key: 'types', label: 'Show the types of the columns', kind: 'boolean' },
    { key: 'declared', label: 'Foreign keys the database declares', kind: 'boolean' },
    { key: 'inferred', label: 'References read from the names of the columns', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const kinds = { declared: booleanParam(params, 'declared', true), inferred: booleanParam(params, 'inferred', true) };
    const result = cardTables(graph, booleanParam(params, 'types', true), kinds);
    return { graph: result.graph, info: result.cards === 0 ? 'no table (not a data model)' : `${result.cards} tables and views` };
  },
};

export const TABLE_CARD_BLOCKS: readonly BlockDefinition[] = [tableCards];
