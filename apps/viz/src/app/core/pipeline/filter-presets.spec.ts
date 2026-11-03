import { describe, expect, it } from 'vitest';

import type { Block } from './block';
import { FILTER_PRESETS, keptKinds, withKinds } from './filter-presets';
import { createBlock } from './registry';

describe('FILTER_PRESETS', () => {
  it('offer the three readings, each with nodes and links to show', () => {
    expect(FILTER_PRESETS.map((preset) => preset.id)).toEqual(['data-oriented', 'hierarchy', 'usage']);
    for (const preset of FILTER_PRESETS) {
      expect(preset.nodeKinds.length).toBeGreaterThan(0);
      expect(preset.edgeKinds.length).toBeGreaterThan(0);
    }
  });

  it('show the hierarchy links only for the hierarchy', () => {
    expect(FILTER_PRESETS.filter((preset) => preset.hierarchyLinks).map((preset) => preset.id)).toEqual(['hierarchy']);
  });
});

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
