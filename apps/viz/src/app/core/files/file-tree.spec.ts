import { describe, expect, it } from 'vitest';

import { buildTree, languageOf, matchFiles } from './file-tree';

describe('buildTree', () => {
  it('nests files in folders, folders first', () => {
    const tree = buildTree([{ path: 'b.rs' }, { path: 'src/a/x.rs' }, { path: 'src/a/y.rs' }, { path: 'src/m.rs' }]);
    expect(tree.map((node) => node.name)).toEqual(['src', 'b.rs']);
    expect(tree[0].children?.map((node) => node.name)).toEqual(['a', 'm.rs']);
  });

  it('merges a folder holding a single folder', () => {
    const [node] = buildTree([{ path: 'a/b/c/x.rs' }, { path: 'a/b/c/y.rs' }]);
    expect(node.name).toBe('a/b/c');
    expect(node.children).toHaveLength(2);
  });
});

describe('languageOf', () => {
  it('reads the extension', () => {
    expect(languageOf('src/main.rs')).toBe('rust');
    expect(languageOf('README')).toBeNull();
  });
});

describe('matchFiles', () => {
  const files = [{ path: 'src/app/main.ts' }, { path: 'src/app/menu/menu-bar.ts' }, { path: 'README.md' }];

  it('keeps the paths holding every word, shortest first', () => {
    expect(matchFiles(files, 'SRC me')).toEqual(['src/app/menu/menu-bar.ts']);
    expect(matchFiles(files, 'ts')).toEqual(['src/app/main.ts', 'src/app/menu/menu-bar.ts']);
  });

  it('finds nothing without words', () => {
    expect(matchFiles(files, '  ')).toEqual([]);
  });
});
