import { describe, expect, it } from 'vitest';

import { createBlock } from '../pipeline/registry';
import { DEFAULT_LIBRARIES } from '../pipeline/libraries';
import { DEFAULT_CLUSTER_STATE } from '../cluster/cluster-state';
import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG } from '../visual-config';
import { applyLayout, captureLayout } from './layout-document';

describe('applyLayout', () => {
  it('builds the blocks and resets the settings it does not mention', () => {
    const applied = applyLayout(
      { name: 'x', blocks: [{ type: 'node-kinds', params: { kinds: ['function'] } }], physics: { layout: 'radial' } },
      [],
    );
    expect(applied.blocks.map((block) => block.type)).toEqual(['node-kinds']);
    expect(applied.blocks[0].params['kinds']).toEqual(['function']);
    expect(applied.physics.layout).toBe('radial');
    expect(applied.visual).toEqual(DEFAULT_VISUAL_CONFIG);
    expect(applied.libraries).toEqual(DEFAULT_LIBRARIES);
  });

  it('keeps the current filters when the layout has none, and puts them after the relations', () => {
    const filter = createBlock('min-degree', { minDegree: 3 });
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'node-kinds' }, { type: 'usage-metrics' }] }, [filter]);
    expect(applied.blocks.map((block) => block.type)).toEqual(['node-kinds', 'usage-metrics', 'min-degree']);
  });

  it('replaces the filters when the layout brings its own', () => {
    const filter = createBlock('min-degree');
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'with-attribute', params: { attribute: 'hub' } }] }, [filter]);
    expect(applied.blocks.map((block) => block.type)).toEqual(['with-attribute']);
  });

  it('keeps the current level of detail, whatever filters the layout brings', () => {
    const detail = createBlock('auto-detail', { budget: 300 });
    const kept = applyLayout({ name: 'x', blocks: [{ type: 'node-kinds' }] }, [createBlock('min-degree'), detail]);
    expect(kept.blocks.map((block) => block.type)).toEqual(['node-kinds', 'min-degree', 'auto-detail']);

    const replaced = applyLayout({ name: 'x', blocks: [{ type: 'with-attribute', params: { attribute: 'hub' } }] }, [detail]);
    expect(replaced.blocks.map((block) => block.type)).toEqual(['with-attribute', 'auto-detail']);
    expect(replaced.blocks[1].params['budget']).toBe(300);
  });

  it('takes the level of detail of the layout when it has one', () => {
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'auto-detail', params: { budget: 50 } }] }, [createBlock('auto-detail', { budget: 300 })]);
    expect(applied.blocks).toHaveLength(1);
    expect(applied.blocks[0].params['budget']).toBe(50);
  });

  it('honours disabled blocks', () => {
    const applied = applyLayout({ name: 'x', blocks: [{ type: 'node-kinds', enabled: false }] }, []);
    expect(applied.blocks[0].enabled).toBe(false);
  });
});

describe('captureLayout', () => {
  it('round-trips through applyLayout', () => {
    const state = {
      blocks: [createBlock('edge-kinds', { kinds: ['calls'] })],
      libraries: { include: true, standard: false },
      cluster: { ...DEFAULT_CLUSTER_STATE, groupBy: 'attribute' as const, attribute: 'cluster' },
      visual: { ...DEFAULT_VISUAL_CONFIG, mesh: { ...DEFAULT_VISUAL_CONFIG.mesh, size: 'uses' } },
      physics: { ...DEFAULT_PHYSICS_CONFIG, layout: 'layers' as const },
    };
    const layout = captureLayout('Mine', 'about', state);

    expect(layout.visual).toEqual({ mesh: { size: 'uses' } });
    expect(layout.physics).toEqual({ layout: 'layers' });
    expect(layout.libraries).toEqual({ include: true });
    expect(layout.cluster).toEqual({ groupBy: 'attribute', attribute: 'cluster' });

    const applied = applyLayout(layout, []);
    expect(applied.visual).toEqual(state.visual);
    expect(applied.physics).toEqual(state.physics);
    expect(applied.libraries).toEqual(state.libraries);
    expect(applied.cluster).toEqual(state.cluster);
    expect(applied.blocks[0].params['kinds']).toEqual(['calls']);
  });

  it('writes nothing for the settings left at their defaults', () => {
    const layout = captureLayout('Plain', '', { blocks: [], libraries: DEFAULT_LIBRARIES, cluster: DEFAULT_CLUSTER_STATE, visual: DEFAULT_VISUAL_CONFIG, physics: DEFAULT_PHYSICS_CONFIG });
    expect(layout).toEqual({ name: 'Plain', blocks: [] });
  });
});
