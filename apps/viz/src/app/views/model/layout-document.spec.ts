import { describe, expect, it } from 'vitest';

import { DEFAULT_CLUSTER_STATE } from '../../layout/clusters/operations/cluster-state';
import { createBlock } from '../operations/registry';
import { DEFAULT_PHYSICS_CONFIG } from './visual-config';
import { applyLayout, captureLayout } from './layout-document';

describe('applyLayout', () => {
  it('builds the analysis blocks and resets the placement settings it does not mention', () => {
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'usage-metrics' }], physics: { layout: 'radial' } }, []);

    expect(applied.blocks.map((block) => block.type)).toEqual(['usage-metrics']);
    expect(applied.physics.layout).toBe('radial');
    expect(applied.physics.friction).toBe(DEFAULT_PHYSICS_CONFIG.friction);
  });

  it('keeps every filter of the view, after the analysis blocks', () => {
    const filters = [createBlock('node-kinds', { kinds: ['function'] }), createBlock('auto-detail', { budget: 300 })];

    const applied = applyLayout({ name: 'x', blocks: [{ type: 'usage-metrics' }] }, [createBlock('communities'), ...filters]);

    expect(applied.blocks.map((block) => block.type)).toEqual(['usage-metrics', 'node-kinds', 'auto-detail']);
  });

  it('ignores a filter block written in a placement', () => {
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'node-kinds' }] }, []);

    expect(applied.blocks).toEqual([]);
  });

  it('leaves the labels of the clusters to the filter', () => {
    const applied = applyLayout({ name: 'x', physics: { showClusterNames: true } }, [], { ...DEFAULT_PHYSICS_CONFIG, showClusterNames: false });

    expect(applied.physics.showClusterNames).toBe(false);
  });

  it('honours disabled blocks', () => {
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'usage-metrics', enabled: false }] }, []);

    expect(applied.blocks[0].enabled).toBe(false);
  });
});

describe('captureLayout', () => {
  it('round-trips through applyLayout and leaves the filters out', () => {
    const state = {
      blocks: [createBlock('usage-metrics'), createBlock('edge-kinds', { kinds: ['calls'] })],
      cluster: { ...DEFAULT_CLUSTER_STATE, groupBy: 'attribute' as const, attribute: 'cluster' },
      physics: { ...DEFAULT_PHYSICS_CONFIG, layout: 'layers' as const },
    };

    const layout = captureLayout('Mine', 'about', state);

    expect(layout.blocks?.map((block) => block.type)).toEqual(['usage-metrics']);
    expect(layout.physics).toEqual({ layout: 'layers' });
    expect(layout.cluster).toEqual({ groupBy: 'attribute', attribute: 'cluster' });
    const applied = applyLayout(layout, [], state.physics);
    expect(applied.physics).toEqual(state.physics);
    expect(applied.cluster).toEqual(state.cluster);
  });

  it('writes nothing for the settings left at their defaults', () => {
    const layout = captureLayout('Plain', '', { blocks: [], cluster: DEFAULT_CLUSTER_STATE, physics: DEFAULT_PHYSICS_CONFIG });

    expect(layout).toEqual({ name: 'Plain', blocks: [] });
  });
});
