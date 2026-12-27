import { describe, expect, it } from 'vitest';

import { DEFAULT_VISUAL_CONFIG } from '../../views/model/visual-config';
import { FLOW_COLORS, FLOW_STOPS } from '../../layout/clusters/operations/group-colors';
import { type LegendInput, buildLegend } from './legend';

const input = (overrides: Partial<LegendInput> = {}): LegendInput => ({
  visual: DEFAULT_VISUAL_CONFIG,
  layerOf: {},
  nodeKinds: new Set(['class', 'method', 'field']),
  edgeKinds: new Set(['calls', 'reads', 'contains']),
  ...overrides,
});

describe('buildLegend', () => {
  it('leaves the kinds to the list of what is shown when the colour and shape follow the type', () => {
    const { nodes } = buildLegend(input());

    expect(nodes.title).toBe('Colour and shape: type');
    expect(nodes.swatches).toEqual([]);
  });

  it('reads the colour of the clusters as a flow, from the sources to the sinks, the central and external apart', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, types: { ...DEFAULT_VISUAL_CONFIG.types, colorBy: 'group' as const } };

    const { nodes } = buildLegend(input({ visual }));

    expect(nodes.title).toBe('Colour: cluster in the flow of uses');
    expect(nodes.gradient).toEqual({
      from: FLOW_COLORS.source,
      through: FLOW_COLORS.through,
      to: FLOW_COLORS.sink,
      stops: FLOW_STOPS,
      low: 'source (uses others)',
      high: 'sink (used by others)',
    });
    expect(nodes.swatches.map((swatch) => swatch.color)).toEqual([FLOW_COLORS.central, FLOW_COLORS.external]);
  });

  it('reads the colour of the choices of the group the same way', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, mesh: { ...DEFAULT_VISUAL_CONFIG.mesh, color: 'group' } };

    const { nodes } = buildLegend(input({ visual }));

    expect(nodes.gradient).not.toBeNull();
    expect(nodes.swatches.map((swatch) => swatch.color)).toEqual([FLOW_COLORS.central, FLOW_COLORS.external]);
  });

  it('reads the colour of the groups of tables as a flow of references', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, types: { ...DEFAULT_VISUAL_CONFIG.types, colorBy: 'group' as const } };

    const { nodes } = buildLegend(input({ visual, dataModel: true }));

    expect(nodes.title).toBe('Colour: group of tables in the flow of references');
    expect(nodes.gradient).not.toBeNull();
    expect(nodes.swatches.map((swatch) => swatch.color)).toEqual([FLOW_COLORS.central, FLOW_COLORS.external]);
  });

  it('describes a gradient when the colour follows a number, and the size', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, mesh: { ...DEFAULT_VISUAL_CONFIG.mesh, color: 'fanIn', size: 'uses' } };

    const { nodes } = buildLegend(input({ visual }));

    expect(nodes.gradient).not.toBeNull();
    expect(nodes.title).toBe('Colour: number of users');
    expect(nodes.notes).toEqual(['Size: number of uses']);
  });

  it('says what the thickness of the links is', () => {
    const visual = { ...DEFAULT_VISUAL_CONFIG, links: { ...DEFAULT_VISUAL_CONFIG.links, widthByCount: true } };

    const { links } = buildLegend(input({ visual }));

    expect(links.notes).toEqual(['Thickness: number of uses']);
    expect(links.gradient).toBeNull();
  });

  it('falls back to a gradient for links of no kind', () => {
    const { links } = buildLegend(input({ edgeKinds: new Set() }));

    expect(links.gradient).not.toBeNull();
  });

  it('says what each sphere holds when kinds are bound to them', () => {
    const { layers } = buildLegend(input({ layerOf: { field: 1, method: 2, class: 2 } }));

    expect(layers).toEqual(['Layer 1 (inner): Field', 'Layer 2: Class, Method']);
  });

  it('says the inner spheres are the most used when no kind is bound', () => {
    expect(buildLegend(input()).layers).toEqual(['Inner layers: the most used, outer ones: the least used']);
  });
});
