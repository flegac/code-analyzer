import { describe, expect, it } from 'vitest';

import { GraphFilter, reduceNodes } from '../operations/graph-filter';
import { GraphModel, linkKey } from './graph.model';

describe('GraphModel', () => {
  it('collects nodes and links from an adjacency list', () => {
    const model = new GraphModel('relation', { a: ['b', 'c'], b: [] });

    expect(model.nodes).toEqual(['a', 'b', 'c']);
    expect(model.links).toHaveLength(2);
  });

  it('builds the containment hierarchy of modules, classes and methods', () => {
    const relation = new GraphModel('relation', { 'pkg.mod::Cls/run': [] });

    const hierarchy = GraphModel.hierarchy(relation);

    expect(hierarchy.adjacency['pkg']).toEqual(['pkg.mod']);
    expect(hierarchy.adjacency['pkg.mod']).toEqual(['pkg.mod::Cls']);
    expect(hierarchy.adjacency['pkg.mod::Cls']).toEqual(['pkg.mod::Cls/run']);
  });
});

describe('GraphFilter', () => {
  const graph = { 'a.x': ['b.y', 'c.z'], 'b.y': [], 'c.z': [] };

  it('keeps only selected nodes and removes excluded ones', () => {
    const filter = new GraphFilter({ selected: ['a.*', 'b.*'], excluded: ['b.y'] });

    expect(filter.apply(graph)).toEqual({ 'a.x': [] });
  });

  it('resolves group references', () => {
    const filter = new GraphFilter({ excluded: ['@internal'], groups: { internal: ['c.*'] } });

    expect(filter.apply(graph)).toEqual({ 'a.x': ['b.y'], 'b.y': [] });
  });

  it('never accepts forbidden nodes', () => {
    const filter = new GraphFilter(null, ['b.y']);

    expect(filter.apply(graph)).toEqual({ 'a.x': ['c.z'], 'c.z': [] });
  });
});

describe('reduceNodes', () => {
  it('merges nodes and drops self links', () => {
    const reduced = reduceNodes({ 'a.b.c': ['a.b.d', 'x.y'] }, (id) => id.split('.').slice(0, 2).join('.'));

    expect(reduced).toEqual({ 'a.b': ['x.y'], 'x.y': [] });
  });
});

describe('GraphModel edge kinds', () => {
  it('attaches the kind of each link', () => {
    const model = new GraphModel('relation', { a: ['b'] }, new Map([[linkKey('a', 'b'), 'calls']]));

    expect(model.links[0].kind).toBe('calls');
  });

  it('nests members of members in the hierarchy', () => {
    const hierarchy = GraphModel.hierarchy(new GraphModel('relation', { 'm::outer/inner': [] }));

    expect(hierarchy.adjacency['m::outer']).toEqual(['m::outer/inner']);
  });
});
