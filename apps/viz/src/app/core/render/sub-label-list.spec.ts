import { describe, expect, it } from 'vitest';

import { subLabels } from './sub-label-list';

const region = (id: string, parent: string | null, depth: number, name?: string) => ({ id, parent, depth, name, center: { x: 0, y: 0, z: 0 }, radius: 1 });

describe('the names of the sub-clusters', () => {
  const solar = [region('p', null, 0), region('p.a', 'p', 1), region('p.a.named', 'p.a', 2, 'parser'), region('p.a.blank', 'p.a', 2)];

  it('leaves an open sub-cluster without a name unnamed', () => {
    expect(subLabels(solar, new Set(), true, () => undefined).map((label) => [label.text])).toEqual([['parser']]);
  });

  it('gives a closed one without a name something to be called', () => {
    const closed = new Map([['p.a.named', 'Lexer'], ['p.a.blank', 'Token']]);

    expect(subLabels(solar, new Set(), true, () => undefined, closed).map((label) => [label.text])).toEqual([['parser'], ['Token']]);
  });
});
