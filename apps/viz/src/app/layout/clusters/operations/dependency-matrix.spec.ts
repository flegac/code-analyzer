import { describe, expect, it } from 'vitest';

import { dependencyMatrix } from './dependency-matrix';

/** `app` uses `services`, which uses `core`; `core` calls `services` back once. */
const pairs = [
  { from: 'app', to: 'services', forward: 4, backward: 0 },
  { from: 'core', to: 'services', forward: 1, backward: 9 },
];

describe('dependencyMatrix', () => {
  it('puts what uses above what is used, a cycle going by its main way', () => {
    expect(dependencyMatrix(pairs).order).toEqual(['app', 'services', 'core']);
  });

  it('tells the uses of each way apart', () => {
    const matrix = dependencyMatrix(pairs);
    expect(matrix.uses('services', 'core')).toBe(9);
    expect(matrix.uses('core', 'services')).toBe(1);
    expect(matrix.uses('app', 'core')).toBe(0);
    expect(matrix.max).toBe(9);
  });
});

describe('dependencyMatrix, shared clusters', () => {
  it('closes the table with those it is told are used from everywhere', () => {
    expect(dependencyMatrix(pairs, (key) => key === 'app').order).toEqual(['services', 'core', 'app']);
  });
});

describe('dependencyMatrix, rows with no exchange', () => {
  it('keeps those it is told to show', () => {
    expect(dependencyMatrix(pairs, undefined, ['alone']).order).toContain('alone');
  });
});
