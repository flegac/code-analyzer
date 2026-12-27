import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeGraph, CodeNode, NodeKind } from '../../../graph/model/code-graph';
import { classifyStructureUsage } from './structure-usage';

const node = (id: string, kind: NodeKind, parent: string | null): CodeNode => ({ id, kind, name: id, parent, attrs: {} });
const use = (source: string, target: string, kind: CodeEdge['kind'] = 'calls', count = 1): CodeEdge => ({ source, target, kind, count });
const graph = (edges: CodeEdge[]): CodeGraph =>
  ({
    schema: 'code-graph/3',
    meta: { name: 't', languages: [], root: '.', generator: { name: 't', version: '0' }, generatedAt: '', format: 0 },
    nodes: [
      node('a', 'package', null),
      node('b', 'package', null),
      node('a.x', 'module', 'a'),
      node('a.y', 'module', 'a'),
      node('b.z', 'module', 'b'),
      node('a.x::f', 'function', 'a.x'),
      node('a.x::g', 'function', 'a.x'),
      node('b.z::h', 'function', 'b.z'),
    ],
    edges: [use('a', 'a.x', 'contains'), use('b', 'b.z', 'contains'), ...edges],
  }) as CodeGraph;

const all = new Set(['imports', 'calls', 'reads', 'writes']);
const kindOf = (result: CodeGraph, source: string, target: string) => result.edges.find((edge) => edge.source === source && edge.target === target)?.kind;

describe('classifyStructureUsage', () => {
  // a.x uses b.z three times, b.z uses a.x once: the way a to b is the usual one
  const g = graph([use('a.x::f', 'b.z::h', 'calls', 3), use('b.z::h', 'a.x::g'), use('a.x::f', 'a.x::g'), use('a.x::f', 'a.y::missing')]);

  it('draws files and folders only, joined by the structure and the classified uses', () => {
    const { graph: result } = classifyStructureUsage(g, 'file', all);
    expect(result.nodes.map((n) => n.id)).toEqual(['a', 'b', 'a.x', 'a.y', 'b.z']);
    expect(result.edges.filter((edge) => edge.kind === 'contains')).toHaveLength(2);
  });

  it('calls the common way along and the rare one against, with the counts added up', () => {
    const { graph: result, along, against } = classifyStructureUsage(g, 'file', all);
    expect(kindOf(result, 'a.x', 'b.z')).toBe('along');
    expect(kindOf(result, 'b.z', 'a.x')).toBe('against');
    expect(result.edges.find((edge) => edge.kind === 'along')?.count).toBe(3);
    expect({ along, against }).toEqual({ along: 1, against: 1 });
  });

  it('leaves a use inside one file out at the level of files and keeps it as within at the level of the code', () => {
    expect(classifyStructureUsage(g, 'file', all).within).toBe(0);
    const { graph: result, within } = classifyStructureUsage(g, 'member', all);
    expect(kindOf(result, 'a.x::f', 'a.x::g')).toBe('within');
    expect(within).toBe(1);
  });

  it('calls a use between a folder and what it holds within, whichever way it goes', () => {
    const { graph: result } = classifyStructureUsage(graph([use('a.x', 'a', 'imports'), use('b.z', 'b', 'imports')]), 'file', all);
    expect(kindOf(result, 'a.x', 'a')).toBe('within');
    expect(kindOf(result, 'b.z', 'b')).toBe('within');
  });

  it('keeps the cards between the files at the level of the types, and folds the rest into the file', () => {
    const cards = graph([use('a.x::f', 'b.z::h', 'calls', 2), use('a.x::f', 'a.x::g')]);
    cards.nodes = cards.nodes.map((n) => (n.id === 'b.z::h' ? { ...n, attrs: { stereotype: 'class' } } : n));
    const { graph: result } = classifyStructureUsage(cards, 'type', all);
    expect(result.nodes.map((n) => n.id)).toEqual(['a', 'b', 'a.x', 'a.y', 'b.z', 'b.z::h']);
    expect(kindOf(result, 'a.x', 'b.z::h')).toBe('along');
  });

  it('keeps only the kinds of use asked for', () => {
    const { graph: result } = classifyStructureUsage(g, 'file', new Set(['reads']));
    expect(result.edges.every((edge) => edge.kind === 'contains')).toBe(true);
  });
});
