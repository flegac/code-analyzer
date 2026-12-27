import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { cardSizeInRadii } from '../../../graph/model/data-class';
import { type BlockDefinition, type BlockOutput, listParam } from '../block';
import { occupiedBy } from './type-cards';

const DEFAULT_KINDS = ['function', 'method', 'variable', 'constant', 'field'];
const KIND_OPTIONS = DEFAULT_KINDS.map((value) => ({ value, label: value }));
const MAX_CHARS = 64;

const nameOf = (node: CodeNode): string => node.name ?? node.id.split(/::|\//).pop() ?? node.id;

const clipped = (text: string): string => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text);

/** What a one-line card reads: the declaration found in the code, else the name alone. */
export const lineOf = (node: CodeNode): string => clipped(typeof node.attrs?.['signature'] === 'string' ? node.attrs['signature'] : nameOf(node));

/** Draws each function and each piece of data that is not part of a card as a card of one line: its name and prototype, or its name and type. */
export function lineCards(graph: CodeGraph, kinds: ReadonlySet<string>): { graph: CodeGraph; cards: number } {
  let cards = 0;
  const nodes = graph.nodes.map((node): CodeNode => {
    if (!kinds.has(node.kind) || node.attrs?.['stereotype'] !== undefined) return node;
    cards++;
    const title = lineOf(node);
    const { width, height } = cardSizeInRadii(0, [], false, title.length);
    return {
      ...node,
      attrs: { ...node.attrs, title, card: 'line', displacement: 0, cardWidth: +width.toFixed(2), cardHeight: +height.toFixed(2), occupies: occupiedBy(width, height) },
    };
  });
  return { graph: cards === 0 ? graph : { ...graph, nodes }, cards };
}

const lineCardsBlock: BlockDefinition = {
  type: 'line-cards',
  label: 'Line cards',
  group: 'transform',
  description:
    'Draws every function, method, variable, constant and field that is not inside a card as a card of one line: the prototype of a function, the name and type of data. Run it after the type cards.',
  defaults: { kinds: DEFAULT_KINDS },
  fields: [{ key: 'kinds', label: 'Drawn as a line', kind: 'multi', options: KIND_OPTIONS }],
  apply: (graph, params): BlockOutput => {
    const { graph: result, cards } = lineCards(graph, new Set(listParam(params, 'kinds')));
    return { graph: result, info: cards === 0 ? 'nothing to draw' : `${cards} line cards` };
  },
};

export const LINE_CARD_BLOCKS: readonly BlockDefinition[] = [lineCardsBlock];
