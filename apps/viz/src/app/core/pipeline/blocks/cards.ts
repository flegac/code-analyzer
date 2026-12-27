import type { AttrValue, CodeNode } from '../../../graph/model/code-graph';
import { listing, sizing } from './data-classes';
import { occupiedBy } from './type-cards';

/** What a node needs to be drawn as a card: its title and stereotype, what it lists in each section, and the room it takes. */
export function cardAttrs(
  title: string,
  stereotype: string,
  data: readonly CodeNode[],
  operations: readonly CodeNode[],
  order: 'used' | 'declared',
): Record<string, AttrValue> {
  const size = sizing(title, stereotype, data, operations);
  return {
    title,
    stereotype,
    displacement: 0,
    ...listing(data, 'data', order),
    ...listing(operations, 'operation', order),
    occupies: occupiedBy(Number(size['cardWidth']), Number(size['cardHeight'])),
    ...size,
  };
}
