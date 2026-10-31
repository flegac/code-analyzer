import { describe, expect, it } from 'vitest';

import { renderTier } from './render-tier';

describe('renderTier', () => {
  it('draws a small graph in full', () => {
    expect(renderTier(100, 200).name).toBe('full');
    expect(renderTier(0, 0).labelBudget).toBe(Infinity);
  });

  it('gives up more as the graph grows', () => {
    const tiers = [renderTier(100, 100), renderTier(1500, 1000), renderTier(4000, 2000), renderTier(20000, 50000)];
    expect(tiers.map((tier) => tier.name)).toEqual(['full', 'light', 'lean', 'minimal']);
    const budgets = tiers.map((tier) => tier.labelBudget);
    expect(budgets).toEqual([...budgets].sort((a, b) => b - a));
    const ticks = tiers.map((tier) => tier.cooldownTicks);
    expect(ticks).toEqual([...ticks].sort((a, b) => b - a));
  });

  it('counts the links as well as the nodes', () => {
    expect(renderTier(500, 4000).name).not.toBe('full');
  });

  it('switches the cluster force and the particles off for a big graph', () => {
    expect(renderTier(5000, 5000)).toMatchObject({ clusterForce: false, particles: false });
  });
});
