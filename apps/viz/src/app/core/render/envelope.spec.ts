import { describe, expect, it } from 'vitest';

import { envelopeIds } from './envelope';

describe('envelopeIds', () => {
  const nodes = [
    { id: 'src', kind: 'package' },
    { id: 'src.a', kind: 'module' },
    { id: 'src.a.Foo', kind: 'class' },
    { id: 'src.b', kind: 'module' },
    { id: 'src.a.Foo.run', kind: 'method' },
  ];

  it('turns the files and folders that are clusters into envelopes', () => {
    expect(envelopeIds(['src', 'src.a'], nodes)).toEqual(new Set(['src', 'src.a']));
  });

  it('keeps a file that is not a cluster as a node', () => {
    expect(envelopeIds(['src'], nodes).has('src.b')).toBe(false);
  });

  it('never hides what is not a file, even when it is a cluster', () => {
    expect(envelopeIds(['src.a.Foo'], nodes).size).toBe(0);
  });

  it('has none without clusters', () => {
    expect(envelopeIds([], nodes).size).toBe(0);
  });
});
