import { describe, expect, it } from 'vitest';

import type { Block } from './block';
import { keptKinds, withKinds } from './filter-presets';
import { createBlock } from './registry';

describe('keptKinds and withKinds', () => {
  const all = ['a', 'b', 'c'];
  const detail = createBlock('auto-detail', { budget: 100 });

  it('keep everything when no block restricts the kinds', () => {
    expect(keptKinds([detail], 'node-kinds', all)).toEqual(all);
  });

  it('read the kinds of the block, and ignore one that is off', () => {
    const block = createBlock('node-kinds', { kinds: ['a'] });

    expect(keptKinds([block], 'node-kinds', all)).toEqual(['a']);
    expect(keptKinds([{ ...block, enabled: false }], 'node-kinds', all)).toEqual(all);
  });

  it('update the block that is there', () => {
    const block = createBlock('node-kinds', { kinds: ['a'] });

    const blocks = withKinds([block, detail], 'node-kinds', ['b', 'c']);

    expect(blocks).toHaveLength(2);
    expect(keptKinds(blocks, 'node-kinds', all)).toEqual(['b', 'c']);
  });

  it('add a missing block before the level of detail, so that the detail applies to what is left', () => {
    const edges = createBlock('edge-kinds');

    const blocks: Block[] = withKinds([edges, detail], 'node-kinds', ['a']);

    expect(blocks.map((block) => block.type)).toEqual(['edge-kinds', 'node-kinds', 'auto-detail']);
  });
});
