import { describe, expect, it } from 'vitest';

import { labelPriority, labelled } from './label-priority';

describe('labelPriority', () => {
  it('puts containers before functions before data', () => {
    expect(labelPriority('module', 0, 3)).toBeGreaterThan(labelPriority('function', 100, 3));
    expect(labelPriority('function', 0, 3)).toBeGreaterThan(labelPriority('field', 100, 3));
  });

  it('prefers the well connected, then the shallow', () => {
    expect(labelPriority('function', 10, 3)).toBeGreaterThan(labelPriority('function', 1, 3));
    expect(labelPriority('function', 1, 2)).toBeGreaterThan(labelPriority('function', 1, 5));
  });
});

describe('labelled', () => {
  const nodes = [{ id: 'a', priority: 1 }, { id: 'b', priority: 9 }, { id: 'c', priority: 5 }];

  it('keeps the best of them within the budget', () => {
    expect([...labelled(nodes, 2)].map((n) => n.id).sort()).toEqual(['b', 'c']);
  });

  it('keeps all of them when the budget allows', () => {
    expect(labelled(nodes, 3).size).toBe(3);
    expect(labelled(nodes, Infinity).size).toBe(3);
  });
});
