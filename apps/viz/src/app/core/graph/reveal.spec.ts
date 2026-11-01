import { describe, expect, it } from 'vitest';

import { REVEAL_STEPS, revealCount, revealOrder } from './reveal';

const depth = (id: string) => id.split('.').length;

describe('revealOrder', () => {
  it('puts what holds the others first and keeps the order within a depth', () => {
    const nodes = ['a.b.c', 'a', 'z.y', 'a.b', 'b'].map((id) => ({ id }));

    expect(revealOrder(nodes, depth).map((node) => node.id)).toEqual(['a', 'b', 'z.y', 'a.b', 'a.b.c']);
  });

  it('does not change the nodes it is given', () => {
    const nodes = [{ id: 'b.c' }, { id: 'a' }];

    revealOrder(nodes, depth);

    expect(nodes.map((node) => node.id)).toEqual(['b.c', 'a']);
  });
});

describe('revealCount', () => {
  it('grows to all the nodes', () => {
    const counts = REVEAL_STEPS.map((_, step) => revealCount(1000, step));

    expect(counts).toEqual([200, 500, 1000]);
  });

  it('never shows more than there are', () => {
    expect(revealCount(1, 0)).toBe(1);
  });
});
