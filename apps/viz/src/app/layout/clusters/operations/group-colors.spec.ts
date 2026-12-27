import { describe, expect, it } from 'vitest';

import { FLOW_COLORS, groupFlowColors } from './group-colors';

const node = (id: string, group: unknown) => ({ id, group });
const link = (source: string, target: string) => ({ source, target });

describe('groupFlowColors', () => {
  it('shades the clusters by their place in the flow: sources blue, sinks amber, through teal', () => {
    // A uses B and C, B uses C: the uses leave A and reach C
    const colors = groupFlowColors([node('a', 'A'), node('b', 'B'), node('c', 'C')], [link('a', 'b'), link('a', 'c'), link('b', 'c')]);

    expect(colors.get('A')).toBe(FLOW_COLORS.source);
    expect(colors.get('B')).toBe(FLOW_COLORS.through);
    expect(colors.get('C')).toBe(FLOW_COLORS.sink);
  });

  it('gives a colour of their own to the clusters linked to one other at most, or to none', () => {
    const colors = groupFlowColors([node('a', 'A'), node('b', 'B'), node('c', 'C'), node('d', 'D')], [link('a', 'b')]);

    for (const group of ['A', 'B', 'C', 'D']) expect(colors.get(group)).toBe(FLOW_COLORS.external);
  });

  it('sets apart a cluster linked both ways to many others', () => {
    const spokes = Array.from({ length: 5 }, (_, index) => `s${index}`);
    const sinks = Array.from({ length: 5 }, (_, index) => `t${index}`);
    const nodes = [node('h', 'H'), ...spokes.map((id) => node(id, id)), ...sinks.map((id) => node(id, id))];
    const links = [...spokes.map((id) => link(id, 'h')), ...sinks.map((id) => link('h', id))];

    const colors = groupFlowColors(nodes, links);

    expect(colors.get('H')).toBe(FLOW_COLORS.central);
    for (const spoke of spokes) expect(colors.get(spoke)).toBe(FLOW_COLORS.external);
  });

  it('gives each cluster a colour of its own when no use leaves one cluster for another', () => {
    const colors = groupFlowColors([node('a', 'A'), node('a2', 'A'), node('b', 'B'), node('c', 'C')], [link('a', 'a2')]);

    expect(new Set(colors.values()).size).toBe(3);
    expect(colors.get('A')).not.toBe(colors.get('B'));
  });

  it('keeps the flow colours when no use leaves a cluster for another: a lone cluster is the source blue, never a stray orange', () => {
    expect(groupFlowColors([node('only', 'Only')]).get('Only')).toBe(FLOW_COLORS.source);
    const two = groupFlowColors([node('a', 'A'), node('b', 'B')]);
    expect([...two.values()]).toEqual([FLOW_COLORS.source, '#0f9d8f']);
  });

  it('leaves the nodes in no cluster out of the colours', () => {
    const colors = groupFlowColors([node('a', 'A'), node('b', null)]);

    expect(colors.has(null)).toBe(false);
    expect(colors.has('A')).toBe(true);
  });
});
