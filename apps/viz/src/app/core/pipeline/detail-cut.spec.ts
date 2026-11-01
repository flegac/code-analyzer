import { describe, expect, it } from 'vitest';

import { ancestorIds, detailCut, idTree } from './detail-cut';

describe('ancestorIds', () => {
  it('goes up from a member to its class, its file and its folders', () => {
    expect(ancestorIds('a.b.c::Class/member')).toEqual(['a.b.c::Class', 'a.b.c', 'a.b', 'a']);
    expect(ancestorIds('a.b.c::run')).toEqual(['a.b.c', 'a.b', 'a']);
    expect(ancestorIds('a.b')).toEqual(['a']);
    expect(ancestorIds('a')).toEqual([]);
  });

  it('goes through nested members', () => {
    expect(ancestorIds('m::A/b/c')).toEqual(['m::A/b', 'm::A', 'm']);
  });
});

/** Two folders: `app` (a, b and c with 4 functions each) and `lib` (one file with 2 functions). */
const ids = [
  'app',
  'app.a',
  'app.b',
  'app.c',
  ...['a', 'b', 'c'].flatMap((file) => Array.from({ length: 4 }, (_, i) => `app.${file}::f${i}`)),
  'lib',
  'lib.x',
  'lib.x::g0',
  'lib.x::g1',
];

const shownNodes = (budget: number) => new Set(detailCut(ids, budget).coverOf.values());

describe('detailCut', () => {
  it('keeps everything when it fits or when there is no limit', () => {
    expect(shownNodes(100).size).toBe(ids.length);
    expect(shownNodes(0).size).toBe(ids.length);
  });

  it('never shows more than the budget', () => {
    for (const budget of [2, 3, 5, 8, 12, 16]) expect(shownNodes(budget).size).toBeLessThanOrEqual(budget);
  });

  it('shows the top level first, then opens the folders level by level', () => {
    expect([...shownNodes(2)].sort()).toEqual(['app', 'lib']);
    const four = shownNodes(5);
    expect(four.has('app')).toBe(true);
    expect([...four].some((id) => id.startsWith('app.'))).toBe(true);
  });

  it('opens the biggest folder first', () => {
    const shown = shownNodes(6);
    expect(shown.has('app.a') || shown.has('app.b') || shown.has('app.c')).toBe(true);
    expect(shown.has('lib.x::g0')).toBe(false);
  });

  it('merges what stays closed into the folder standing for it', () => {
    const cut = detailCut(ids, 2);
    expect(cut.coverOf.get('app.a::f0')).toBe('app');
    expect(cut.coverOf.get('lib.x::g1')).toBe('lib');
    expect(cut.members.get('app')).toBe(16);
  });

  it('counts every id exactly once', () => {
    const cut = detailCut(ids, 6);
    const total = [...cut.members.values()].reduce((sum, count) => sum + count, 0);
    const alone = new Set(cut.coverOf.values()).size - cut.members.size;
    expect(total + alone).toBe(ids.length);
  });

  it('stands for a missing folder with one that only exists as the ancestor of its content', () => {
    const withoutFolders = ['x.a.f::one', 'x.a.f::two', 'x.b.g::three', 'x.b.g::four', 'x.b.h::five'];

    const one = detailCut(withoutFolders, 1);
    expect(new Set(one.coverOf.values())).toEqual(new Set(['x']));
    expect(one.virtual.has('x')).toBe(true);

    // a folder that only holds one other is skipped over at no cost
    const two = detailCut(withoutFolders, 2);
    expect(new Set(two.coverOf.values())).toEqual(new Set(['x.a.f', 'x.b']));
    expect(two.members.get('x.b')).toBe(3);
  });

  it('is repeatable and copes with an empty graph', () => {
    expect(detailCut(ids, 7)).toEqual(detailCut(ids, 7));
    expect(detailCut([], 5).coverOf.size).toBe(0);
  });
});

describe('idTree', () => {
  it('links a part once even when a member comes before it', () => {
    const tree = idTree(['m::Klass/method', 'm::Klass', 'm::Klass/other', 'm']);

    expect(tree.get('m')?.children).toEqual(['m::Klass']);
    expect(tree.get('m::Klass')?.children).toEqual(['m::Klass/method', 'm::Klass/other']);
    expect(tree.get('m')?.size).toBe(4);
  });

  it('does not multiply the parts of a deep hierarchy', () => {
    const ids = [];
    for (let leaf = 0; leaf < 4; leaf++) ids.push(`a.b.c.d.e.f::K${leaf}/m`);
    for (let leaf = 0; leaf < 4; leaf++) ids.push(`a.b.c.d.e.f::K${leaf}`);
    ids.push('a.b.c.d.e.f', 'a.b.c.d.e', 'a.b.c.d', 'a.b.c', 'a.b', 'a');

    const tree = idTree(ids);

    expect([...tree.values()].reduce((sum, entry) => sum + entry.children.length, 0)).toBe(tree.size - 1);
    expect(tree.get('a')?.size).toBe(ids.length);
  });
});
