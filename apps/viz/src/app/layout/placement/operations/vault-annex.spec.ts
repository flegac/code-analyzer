import { describe, expect, it } from 'vitest';

import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { packBands, vaultBlocksOf, wrapAnnex } from './vault-annex';

const card = (id: string, layer: string, width = 10, height = 6): CodeNode => ({ id, kind: 'table', name: id, attrs: { vaultLayer: layer, cardWidth: width, cardHeight: height } });

describe('vaultBlocksOf', () => {
  it('puts the tables of the annex in a box per schema, the others in their layer', () => {
    const graph: CodeGraph = { schema: 'code-graph/3', meta: { name: 'dv' }, nodes: [card('hub', 'Raw Vault'), card('crm::map', 'Other'), card('loose', 'Other')], edges: [] };
    const blocks = vaultBlocksOf(graph, new Map([['hub', 'raw_vault'], ['crm::map', 'crm']]));
    expect(blocks.get('hub')).toBe('Raw Vault');
    expect(blocks.get('crm::map')).toBe('Other/crm');
    expect(blocks.get('loose')).toBe('Other');
  });
});

describe('wrapAnnex', () => {
  it('lays the tables in rows no wider than asked, in the order of what they lead to', () => {
    const nodes = ['a', 'b', 'c', 'd'].map((id) => card(id, 'Other'));
    const aims = new Map([['a', 30], ['b', 10], ['c', 20], ['d', 0]]);
    // room for two cards of 10 and a gap of 2 per row
    const positions = wrapAnnex(nodes, aims, 22, 1, 2);
    const at = (id: string) => positions.get(id)!;
    expect(at('d').y).toBeCloseTo(at('b').y);
    expect(at('c').y).toBeCloseTo(at('a').y);
    expect(at('d').y).toBeGreaterThan(at('c').y);
    expect(at('d').x).toBeLessThan(at('b').x);
    for (const id of ['a', 'b', 'c', 'd']) expect(Math.abs(at(id).x) + 5).toBeLessThanOrEqual(11 + 1e-6);
  });

  it('keeps one row when nothing bounds its width', () => {
    const positions = wrapAnnex(['a', 'b', 'c'].map((id) => card(id, 'Other')), new Map(), Infinity, 1, 2);
    expect(new Set([...positions.values()].map((at) => at.y)).size).toBe(1);
  });
});

describe('packBands', () => {
  it('shares a band between boxes that do not overlap, and opens one for those that do', () => {
    const bands = packBands(
      [
        { id: 'left', layers: 1, left: 0, right: 10 },
        { id: 'right', layers: 1, left: 14, right: 20 },
        { id: 'across', layers: 2, left: 5, right: 18 },
        { id: 'touching', layers: 1, left: 11, right: 13 },
      ],
      1,
    );
    expect(bands.get('left')).toBe(0);
    expect(bands.get('touching')).toBe(0);
    expect(bands.get('right')).toBe(0);
    expect(bands.get('across')).toBe(1);
  });

  it('sets the boxes under the fewest layers the highest, whatever their order along the row', () => {
    const bands = packBands(
      [
        { id: 'wide', layers: 3, left: 0, right: 30 },
        { id: 'pair', layers: 2, left: 0, right: 20 },
        { id: 'one', layers: 1, left: 5, right: 10 },
      ],
      1,
    );
    expect([bands.get('one'), bands.get('pair'), bands.get('wide')]).toEqual([0, 1, 2]);
  });
});
