import { describe, expect, it } from 'vitest';

import { MAX_KEPT, keptWhole, levelsAround, scopeAround, scopeInside, seenSpheres } from './level-marks';

const sphere = (id: string, parent: string | null, depth: number) => ({ id, parent, depth });
const spheres = [sphere('all', null, 0), sphere('a', 'all', 1), sphere('a1', 'a', 2), sphere('a2', 'a', 2), sphere('b', 'all', 1)];

describe('levelsAround', () => {
  it('gives the cluster, the one holding it and those it holds', () => {
    const found = levelsAround(spheres, 'a1')!;
    expect([found.current.id, found.parent?.id, found.children.length]).toEqual(['a1', 'a', 0]);
    expect(levelsAround(spheres, 'a')!.children.map((one) => one.id)).toEqual(['a1', 'a2']);
  });

  it('does not count the whole project as a level', () => {
    expect(levelsAround(spheres, 'a')!.parent).toBeNull();
    expect(levelsAround(spheres, 'all')).toBeNull();
  });
});

describe('seenSpheres', () => {
  it('passes through a sphere that is not drawn', () => {
    const chain = [sphere('root', null, 0), { ...sphere('src', 'root', 1), shown: false }, sphere('core', 'src', 2)];

    expect(seenSpheres(chain).map((one) => [one.id, one.parent])).toEqual([['root', null], ['core', 'root']]);
  });
});

describe('keptWhole', () => {
  const path = (...ids: string[]) => ids.map((id) => ({ id }));

  it('gives the elements under the cluster', () => {
    expect([...keptWhole([path('a', 'a1', 'x'), path('a', 'y'), path('b', 'z')], 'a')]).toEqual(['x', 'y']);
  });

  it('keeps none of a cluster too big to be read in one view', () => {
    const many = Array.from({ length: MAX_KEPT + 1 }, (_, index) => path('a', `n${index}`));
    expect(keptWhole(many, 'a').size).toBe(0);
  });
});

describe('scopeAround', () => {
  const path = (...ids: string[]) => ids.map((id) => ({ id }));
  const paths = [path('a', 'a1', 'a11', 'x'), path('a', 'a1', 'y'), path('a', 'a2', 'a21', 'z'), path('a', 'own'), path('b', 'b1', 'w')];

  it('keeps the parent, the cluster, those beside it and those inside it', () => {
    const found = scopeAround(paths, 'a1')!;
    expect([...found.clusters].sort()).toEqual(['a', 'a1', 'a11', 'a2']);
    expect([...found.nodes].sort()).toEqual(['own', 'x', 'y']);
  });

  it('keeps the other clusters of the first level beside one of them, without their inside', () => {
    const found = scopeAround(paths, 'a')!;
    expect([...found.clusters].sort()).toEqual(['a', 'a1', 'a2', 'b']);
    expect(found.nodes.has('w')).toBe(false);
  });

  it('keeps only what the holder holds when one of its elements is picked', () => {
    const found = scopeInside(paths, 'a1')!;
    expect([...found.clusters].sort()).toEqual(['a1', 'a11']);
    expect([...found.nodes]).toEqual(['y']);
  });

  it('is null for a cluster holding nothing', () => {
    expect(scopeAround(paths, 'none')).toBeNull();
  });
});
