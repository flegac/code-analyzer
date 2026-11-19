import { describe, expect, it } from 'vitest';

import { type UncrossBox, type UncrossCard, type UncrossLink, uncross } from './uncross';

const card = (id: string, x: number, y: number, block: string, group = id, width = 4, height = 4): UncrossCard => ({ id, x, y, block, group, width, height });
const link = (source: string, target: string): UncrossLink => ({ source, target });
const boxes = (blocks: readonly string[], top = 20, bottom = -20): Map<string, UncrossBox> => new Map(blocks.map((block) => [block, { top, bottom }] as const));

const crossings = (cards: readonly UncrossCard[], links: readonly UncrossLink[]): number => {
  const at = new Map(cards.map((candidate) => [candidate.id, candidate] as const));
  const side = (a: UncrossCard, b: UncrossCard, card: UncrossCard): number => Math.sign((b.x - a.x) * (card.y - a.y) - (b.y - a.y) * (card.x - a.x));
  let count = 0;
  for (let i = 0; i < links.length; i++)
    for (let j = i + 1; j < links.length; j++) {
      const [a, b, c, d] = [at.get(links[i].source)!, at.get(links[i].target)!, at.get(links[j].source)!, at.get(links[j].target)!];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) count++;
    }
  return count;
};

describe('uncross', () => {
  it('sorts the cards of a layer by where those they are linked to stand, until the links cross no more', () => {
    const cards = [card('a1', -10, -5, 'A'), card('a2', -10, 5, 'A'), card('b1', 10, -5, 'B'), card('b2', 10, 5, 'B')];
    const links = [link('a1', 'b2'), link('a2', 'b1')];
    expect(crossings(cards, links)).toBe(1);

    expect(uncross(cards, links, boxes(['A', 'B']))).toBe(true);

    expect(crossings(cards, links)).toBe(0);
    expect(cards.map(({ id, y }) => [id, y])).toEqual([
      ['a1', 5],
      ['a2', -5],
      ['b1', -5],
      ['b2', 5],
    ]);
  });

  it('leaves the cards where they are when the links already cross nothing', () => {
    const cards = [card('a1', -10, -5, 'A'), card('a2', -10, 5, 'A'), card('b1', 10, -5, 'B'), card('b2', 10, 5, 'B')];
    const links = [link('a1', 'b1'), link('a2', 'b2')];
    expect(uncross(cards, links, boxes(['A', 'B']))).toBe(false);
    expect(cards.map(({ y }) => y)).toEqual([-5, 5, -5, 5]);
  });

  it('moves the cards of a cluster together, keeping the ring around its hub', () => {
    const cards = [card('hub', -10, 0, 'A', 'g'), card('sat', -7, 3, 'A', 'g'), card('other', 10, 0, 'B')];
    const links = [link('hub', 'other')];
    uncross(cards, links, boxes(['A', 'B']));
    // the satellite keeps its place from the hub
    expect(cards[1].x - cards[0].x).toBe(3);
    expect(cards[1].y - cards[0].y).toBe(3);
  });

  it('does not move a card held in place, nor the cluster it is in', () => {
    const cards = [card('a1', -10, -5, 'A'), card('a2', -10, 5, 'A'), card('b1', 10, -5, 'B'), card('b2', 10, 5, 'B')];
    cards[0].pinned = true;
    cards[1].pinned = true;
    const links = [link('a1', 'b2'), link('a2', 'b1')];
    expect(uncross(cards, links, boxes(['A', 'B']))).toBe(true);
    // the cards held stand still; the other layer comes to them
    expect(cards.slice(0, 2).map(({ y }) => y)).toEqual([-5, 5]);
    expect(cards.slice(2).map(({ y }) => y)).toEqual([5, -5]);
    expect(crossings(cards, links)).toBe(0);
  });

  it('keeps every card inside the box of its layer', () => {
    const cards = [card('a1', -10, -4, 'A'), card('a2', -10, 4, 'A'), card('b1', 10, -4, 'B'), card('b2', 10, 4, 'B')];
    const links = [link('a1', 'b2'), link('a2', 'b1')];
    expect(uncross(cards, links, boxes(['A', 'B'], 6, -6))).toBe(true);
    for (const moved of cards) {
      expect(moved.y).toBeGreaterThanOrEqual(-6 + moved.height / 2 - 1e-6);
      expect(moved.y).toBeLessThanOrEqual(6 - moved.height / 2 + 1e-6);
    }
    expect(crossings(cards, links)).toBe(0);
  });

  it('keeps the clusters on the lines of the grid while it sweeps the layers', () => {
    const cards = [card('a1', -10, -10, 'A'), card('a2', -10, 0, 'A'), card('b1', 10, -10, 'B'), card('b2', 10, 0, 'B')];
    const links = [link('a1', 'b2'), link('a2', 'b1')];
    expect(crossings(cards, links)).toBe(1);

    expect(uncross(cards, links, boxes(['A', 'B']), undefined, 10)).toBe(true);

    expect(crossings(cards, links)).toBe(0);
    // each cluster moves by whole steps of 10 from where it stood, so its cards keep their lines
    expect(cards.map(({ y }) => y)).toEqual([0, -10, -10, 0]);
  });

  it('moves a cluster by whole steps of the grid, even when its middle falls between the lines', () => {
    const cards = [
      card('g0', -10, 0, 'A', 'g'),
      card('g1', -10, 20, 'A', 'g'),
      card('h', -10, 10, 'A'),
      card('b0', 10, 20, 'B'),
      card('b1', 10, 40, 'B'),
      card('b2', 10, 10, 'B'),
    ];
    const links = [link('g0', 'b0'), link('g1', 'b1'), link('h', 'b2')];
    expect(crossings(cards, links)).toBe(1);

    expect(uncross(cards, links, boxes(['A', 'B'], 60, -60), undefined, 20)).toBe(true);

    expect(crossings(cards, links)).toBe(0);
    // the cluster moved by one step of 20, so its cards followed, and still stand on the lines they did
    expect(cards.filter(({ id }) => id.startsWith('g')).map(({ y }) => y)).toEqual([20, 40]);
  });

  it('does nothing when the cards are not in layers', () => {
    const cards = [card('a', -10, -5, 'A'), card('b', 10, 5, 'A')];
    expect(uncross(cards, [link('a', 'b')], boxes(['A']))).toBe(false);
  });
});
