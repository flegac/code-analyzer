import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { NAME_SEPARATOR, cardSizeInRadii, sectionRows } from '../../../graph/model/data-class';
import type { BlockDefinition, BlockOutput } from '../block';
import { occupiedBy } from './type-cards';

/** The nodes that hold the text of a statement: SQL queries, views, functions and procedures. */
const codeOf = (node: CodeNode): string | null => {
  const code = node.attrs?.['code'];
  return node.kind === 'function' && typeof node.attrs?.['sql'] === 'string' && typeof code === 'string' && code !== '' ? code : null;
};

/** Draws each SQL statement as a card holding its text; the links to the tables and columns it touches stay. */
export function cardQueries(graph: CodeGraph): { graph: CodeGraph; cards: number } {
  let cards = 0;
  const nodes = graph.nodes.map((node): CodeNode => {
    const code = codeOf(node);
    if (code === null) return node;
    cards++;
    const lines = code.split(NAME_SEPARATOR);
    const title = node.name ?? node.id.split(/::|\//).pop() ?? node.id;
    const stereotype = String(node.attrs?.['sql']);
    const widest = Math.max(stereotype.length + 2, ...lines.map((line) => line.length));
    const { width, height } = cardSizeInRadii(widest, [sectionRows(lines.length)], true, title.length);
    return {
      ...node,
      attrs: {
        ...node.attrs,
        title,
        stereotype,
        displacement: 0,
        operationNames: code,
        operations: lines.length,
        cardWidth: +width.toFixed(2),
        cardHeight: +height.toFixed(2),
        occupies: occupiedBy(width, height),
      },
    };
  });
  return { graph: cards === 0 ? graph : { ...graph, nodes }, cards };
}

const queryCards: BlockDefinition = {
  type: 'query-cards',
  label: 'Query cards',
  group: 'transform',
  description: 'Draws each SQL query, view, function and procedure as a card with its text, instead of a bare node. The links to the tables and columns it reads or writes stay.',
  defaults: {},
  fields: [],
  apply: (graph): BlockOutput => {
    const { graph: result, cards } = cardQueries(graph);
    return { graph: result, info: cards === 0 ? 'no statement to draw' : `${cards} statements as cards` };
  },
};

export const QUERY_CARD_BLOCKS: readonly BlockDefinition[] = [queryCards];
