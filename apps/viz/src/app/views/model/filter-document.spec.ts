import { describe, expect, it } from 'vitest';

import { keptKinds } from '../operations/filter-presets';
import { createBlock } from '../operations/registry';
import { applyFilter, captureFilter } from './filter-document';

const kinds = { nodes: ['function', 'method', 'class'], edges: ['calls', 'reads'] };
const filter = { name: 'x', nodeKinds: ['function', 'method', 'module'], edgeKinds: ['calls'] };

describe('applyFilter', () => {
  it('keeps the kinds of the filter that the graph has', () => {
    const applied = applyFilter(filter, [], kinds);

    expect(keptKinds(applied.blocks, 'node-kinds', [])).toEqual(['function', 'method']);
    expect(keptKinds(applied.blocks, 'edge-kinds', [])).toEqual(['calls']);
  });

  it('shows the labels unless told otherwise, and no links of the hierarchy', () => {
    expect(applyFilter(filter, [], kinds)).toMatchObject({ hierarchyLinks: false, labels: { nodes: true, clusters: true } });
    expect(applyFilter({ ...filter, hierarchyLinks: true, labels: { nodes: false } }, [], kinds)).toMatchObject({
      hierarchyLinks: true,
      labels: { nodes: false, clusters: true },
    });
  });

  it('replaces the extra filters, and keeps the analysis blocks and the level of detail', () => {
    const current = [createBlock('usage-metrics'), createBlock('min-degree', { minDegree: 3 }), createBlock('auto-detail', { budget: 300 })];

    const applied = applyFilter({ ...filter, blocks: [{ type: 'min-edge-count', params: { minCount: 1 } }] }, current, kinds);

    expect(applied.blocks.map((block) => block.type)).toEqual(['usage-metrics', 'min-edge-count', 'node-kinds', 'edge-kinds', 'auto-detail']);
  });
});

describe('captureFilter', () => {
  it('round-trips through applyFilter', () => {
    const state = { blocks: applyFilter(filter, [], kinds).blocks, hierarchyLinks: true, labels: { nodes: false, clusters: true } };

    const captured = captureFilter('Mine', 'about', state, kinds);

    expect(captured).toMatchObject({ name: 'Mine', nodeKinds: ['function', 'method'], edgeKinds: ['calls'], hierarchyLinks: true, labels: { nodes: false, clusters: true } });
    expect(applyFilter(captured, [], kinds)).toMatchObject({ hierarchyLinks: true, labels: { nodes: false, clusters: true } });
  });
});

describe('hiding the tests', () => {
  const kinds = { nodes: ['class'], edges: ['type_of'] };
  const filter = { name: 'Data model', nodeKinds: ['class'], edgeKinds: ['type_of'] };

  it('is on only when the filter asks for it, and a filter captured keeps it', () => {
    expect(applyFilter(filter, [], kinds).hideTests).toBe(true);
    expect(applyFilter({ ...filter, hideTests: false }, [], kinds).hideTests).toBe(false);
    const state = { blocks: applyFilter(filter, [], kinds).blocks, hierarchyLinks: false, hideTests: true, labels: { nodes: true, clusters: true } };
    expect(captureFilter('Mine', undefined, state, kinds).hideTests).toBeUndefined();
    expect(captureFilter('Mine', undefined, { ...state, hideTests: false }, kinds).hideTests).toBe(false);
  });
});
