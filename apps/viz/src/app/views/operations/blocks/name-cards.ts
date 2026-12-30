import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { nameCardSizeInRadii } from '../../../graph/model/data-class';
import type { BlockDefinition, BlockOutput } from '../block';
import { occupiedBy } from './type-cards';

/** True when a card lists members or rows: there is something to open it for. */
export const hasDetails = (read: (key: string) => unknown): boolean => typeof read('dataNames') === 'string' || typeof read('operationNames') === 'string';

/** Reduces every card to the name of what it shows: it takes the room of that name alone, the rest is read by opening it. */
export function nameCards(graph: CodeGraph): { graph: CodeGraph; cards: number } {
  let cards = 0;
  const nodes = graph.nodes.map((node): CodeNode => {
    const attrs = node.attrs;
    if (!attrs || (attrs['stereotype'] === undefined && attrs['card'] !== 'line')) return node;
    cards++;
    const expandable = hasDetails((key) => attrs[key]);
    // a line card reads its declaration: its name alone is shorter
    const title = attrs['card'] === 'line' ? (node.name ?? String(attrs['title'])) : String(attrs['title'] ?? node.name ?? node.id);
    const { width, height } = nameCardSizeInRadii(title.length, expandable);
    return { ...node, attrs: { ...attrs, title, compact: 'name', cardWidth: +width.toFixed(2), cardHeight: +height.toFixed(2), occupies: occupiedBy(width, height) } };
  });
  return { graph: cards === 0 ? graph : { ...graph, nodes }, cards };
}

const nameCardsBlock: BlockDefinition = {
  type: 'name-cards',
  label: 'Name cards',
  group: 'transform',
  description: 'Shows each card as its name alone, in the colour of its kind: less room, bigger text. The button of a card opens all it lists. Run it after the other cards.',
  defaults: {},
  fields: [],
  apply: (graph): BlockOutput => {
    const { graph: result, cards } = nameCards(graph);
    return { graph: result, info: cards === 0 ? 'no card' : `${cards} cards by their name` };
  },
};

export const NAME_CARD_BLOCKS: readonly BlockDefinition[] = [nameCardsBlock];
