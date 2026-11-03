import { describe, expect, it } from 'vitest';

import { DEFAULT_VISUAL_CONFIG } from '../visual-config';
import { type LegendInput, buildLegend } from './legend';

const input = (overrides: Partial<LegendInput> = {}): LegendInput => ({
  visual: DEFAULT_VISUAL_CONFIG,
  layerOf: {},
  nodeKinds: new Set(['class', 'method', 'field']),
  edgeKinds: new Set(['calls', 'reads', 'contains']),
  hasHierarchyLinks: true,
  clusters: [],
  subProjects: false,
  ...overrides,
});

describe('buildLegend', () => {
  it('names the colour and shape of each kind in the graph, and only those', () => {
    const { nodes } = buildLegend(input());

    expect(nodes.title).toBe('Colour and shape: type');
    expect(nodes.swatches.map((swatch) => swatch.label)).toEqual(['Class', 'Method', 'Field']);
    expect(nodes.swatches.every((swatch) => swatch.color.startsWith('#') && swatch.shape !== 'line')).toBe(true);
  });

  it('shows the kinds merged into one look as one entry', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, types: { ...DEFAULT_VISUAL_CONFIG.types, merge: { data: true, transformations: true, types: false } } };

    const { nodes } = buildLegend(input({ visual, nodeKinds: new Set(['method', 'function', 'field', 'constant']) }));

    expect(nodes.swatches.map((swatch) => swatch.label)).toEqual(['Function, method', 'Field, variable, constant']);
  });

  it('gives the colour of each cluster when the nodes take it, the first ones only', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, types: { ...DEFAULT_VISUAL_CONFIG.types, colorBy: 'group' as const } };
    const clusters = Array.from({ length: 11 }, (_, index) => ({ label: `c${index}`, color: '#123456' }));

    const { nodes } = buildLegend(input({ visual, clusters }));

    expect(nodes.title).toBe('Colour: cluster');
    expect(nodes.swatches).toHaveLength(9);
    expect(nodes.swatches[8].label).toBe('3 more');
  });

  it('describes a gradient when the colour follows a number, and the size', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, mesh: { ...DEFAULT_VISUAL_CONFIG.mesh, color: 'fanIn', size: 'uses' } };

    const { nodes } = buildLegend(input({ visual }));

    expect(nodes.gradient).not.toBeNull();
    expect(nodes.title).toBe('Colour: number of users');
    expect(nodes.notes).toEqual(['Size: number of uses']);
  });

  it('gives one colour per cluster when the colour follows the group, not a gradient', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, mesh: { ...DEFAULT_VISUAL_CONFIG.mesh, color: 'group' } };

    const { nodes } = buildLegend(input({ visual, clusters: [{ label: 'mesh', color: '#111111' }] }));

    expect(nodes.gradient).toBeNull();
    expect(nodes.swatches.map((swatch) => swatch.label)).toEqual(['mesh']);
  });

  it('names the kinds of link present, the hierarchy and the thickness', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, links: { ...DEFAULT_VISUAL_CONFIG.links, widthByCount: true } };

    const { links } = buildLegend(input({ visual }));

    expect(links.swatches.map((swatch) => swatch.label)).toEqual(['Calls', 'Reads', 'Contains (folder, file, class)']);
    expect(links.notes).toEqual(['Thickness: number of uses']);
    expect(links.gradient).toBeNull();
  });

  it('falls back to a gradient for links of no kind', () => {
    const { links } = buildLegend(input({ edgeKinds: new Set(), hasHierarchyLinks: false }));

    expect(links.gradient).not.toBeNull();
  });

  it('says what each sphere holds when kinds are bound to them', () => {
    const { layers } = buildLegend(input({ layerOf: { field: 1, method: 2, class: 2 } }));

    expect(layers).toEqual(['Sphere 1 (inner): Field', 'Sphere 2: Class, Method']);
  });

  it('says the inner spheres are the most used when no kind is bound', () => {
    expect(buildLegend(input()).layers).toEqual(['Inner spheres: the most used, outer ones: the least used']);
  });
});
