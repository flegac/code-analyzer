import { describe, expect, it } from 'vitest';

import { type Member, divergenceOf, partWeight } from './divergence';

const member = (id: string, file: string, group: string): Member => ({ id, name: id, file, group, project: 'p' });

describe('the difference between the folders and the usage groups', () => {
  const found = divergenceOf([
    member('a', 'app/render/a.ts', 'c1'),
    member('b', 'app/render/b.ts', 'c1'),
    member('c', 'app/services/c.ts', 'c1'),
    member('d', 'app/ui/d.ts', 'c2'),
    member('e', 'app/layout/e.ts', 'c2'),
  ]);

  it('gives a group the folder holding most of it, and tells what is stored elsewhere', () => {
    expect(found.groups[0]).toMatchObject({ id: 'c1', home: 'app/render', size: 3, away: [{ id: 'c' }] });
    expect(['a', 'c'].map((id) => found.nodes.get(id)!.weight)).toEqual([0, 1]);
  });

  it('gives no home to a group spread over the folders of the project', () => {
    expect(found.groups[1]).toMatchObject({ id: 'c2', home: null });
    expect(found.nodes.get('d')!.weight).toBe(0.5);
    expect([found.agreeing, found.total]).toEqual([2, 5]);
  });

  it('makes a part stand out before most of it differs', () => {
    expect([partWeight([0, 0]), partWeight([1, 0, 0, 0, 0]), partWeight([1, 1, 0])]).toEqual([0, 0.5, 1]);
  });
});
