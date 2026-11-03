import { describe, expect, it } from 'vitest';

import { type CodeEdge, type CodeGraph, type CodeNode, type EdgeKind, type NodeKind, SCHEMA } from '../graph/code-graph';
import { linkKey } from '../graph/graph.model';
import { evaluate, worstNodes } from './evaluate';
import { NOTIONS } from './notions';
import { problemColor } from './problem-color';
import { stronglyConnected } from './scc';

const node = (id: string, kind: NodeKind, cluster?: string, parent?: string): CodeNode => ({ id, kind, parent: parent ?? null, ...(cluster ? { attrs: { cluster } } : {}) });
const edge = (source: string, target: string, kind: EdgeKind, count = 1): CodeEdge => ({ source, target, kind, count });
const graphOf = (nodes: CodeNode[], edges: CodeEdge[]): CodeGraph => ({ schema: SCHEMA, meta: { name: 't' }, nodes, edges });

describe('data oriented', () => {
  const graph = graphOf(
    [node('a', 'function', 'k1'), node('b', 'function', 'k2'), node('d1', 'field', 'k1'), node('d2', 'field', 'k2'), node('dead', 'field', 'k1')],
    [edge('a', 'd1', 'writes'), edge('a', 'd2', 'reads'), edge('b', 'd1', 'writes'), edge('a', 'dead', 'writes')],
  );
  const report = evaluate(graph, 'data-oriented');

  it('weighs a read or a write across clusters, a write more', () => {
    expect(report.links.get(linkKey('a', 'd2'))?.weight).toBeCloseTo(0.6);
    expect(report.links.get(linkKey('b', 'd1'))?.weight).toBeCloseTo(0.9);
    expect(report.links.has(linkKey('a', 'd1'))).toBe(false);
  });

  it('finds data written from several clusters and data nobody reads', () => {
    expect(report.nodes.get('d1')?.findings.map((f) => f.rule)).toEqual(expect.arrayContaining(['Written from several clusters', 'Written from many places']));
    expect(report.nodes.get('dead')?.findings.some((f) => f.rule === 'Data nobody reads')).toBe(true);
  });

  it('leaves a correct node out', () => {
    expect(report.nodes.get('d2')?.weight ?? 0).toBeLessThan(0.5);
    expect(report.nodes.get('a')?.weight).toBeGreaterThan(0);
  });

  it('never goes over 1, and puts the worst first', () => {
    for (const verdict of report.nodes.values()) expect(verdict.weight).toBeLessThanOrEqual(1);
    const [first] = worstNodes(report, 3);
    expect(first.verdict.weight).toBe(Math.max(...[...report.nodes.values()].map((v) => v.weight)));
  });
});

describe('hierarchy', () => {
  it('finds an import cycle and its links', () => {
    const graph = graphOf([node('m1', 'module'), node('m2', 'module'), node('m3', 'module')], [edge('m1', 'm2', 'imports'), edge('m2', 'm1', 'imports'), edge('m2', 'm3', 'imports')]);
    const report = evaluate(graph, 'hierarchy');

    expect(report.nodes.get('m1')?.weight).toBeGreaterThanOrEqual(0.6);
    expect(report.links.get(linkKey('m1', 'm2'))?.weight).toBe(1);
    expect(report.links.has(linkKey('m2', 'm3'))).toBe(false);
    expect(report.nodes.has('m3')).toBe(false);
  });

  it('finds a deep inheritance chain', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const graph = graphOf(ids.map((id) => node(id, 'class')), [edge('a', 'b', 'extends'), edge('b', 'c', 'extends'), edge('c', 'd', 'extends'), edge('d', 'e', 'extends')]);

    expect(evaluate(graph, 'hierarchy').nodes.get('a')?.findings[0].rule).toBe('Deep inheritance');
  });

  it('finds a part that holds too much', () => {
    const members = Array.from({ length: 40 }, (_, i) => node(`m::f${i}`, 'function', undefined, 'm'));
    const report = evaluate(graphOf([node('m', 'module'), ...members], []), 'hierarchy');

    expect(report.nodes.get('m')?.weight).toBeCloseTo(1 / 3);
  });
});

describe('usage', () => {
  it('finds a hub, calls in a cycle and a node nobody uses', () => {
    const users = Array.from({ length: 30 }, (_, i) => node(`u${i}`, 'function'));
    const graph = graphOf(
      [node('hub', 'function'), node('x', 'function'), node('y', 'function'), node('lonely', 'function'), ...users],
      [...users.map((u) => edge(u.id, 'hub', 'calls')), edge('x', 'y', 'calls'), edge('y', 'x', 'calls')],
    );
    const report = evaluate(graph, 'usage');

    expect(report.nodes.get('hub')?.weight).toBeGreaterThan(0.5);
    expect(report.nodes.get('x')?.findings.some((f) => f.rule === 'Calls in a cycle')).toBe(true);
    expect(report.links.get(linkKey('x', 'y'))?.weight).toBeCloseTo(0.6);
  });
});

describe('every notion', () => {
  it('documents each of its rules', () => {
    for (const notion of Object.values(NOTIONS)) {
      expect(notion.rules.length).toBeGreaterThan(0);
      for (const rule of notion.rules) for (const text of [rule.label, rule.summary, rule.why, rule.weight, rule.needs]) expect(text.length, `${notion.id}/${rule.id}`).toBeGreaterThan(8);
    }
  });

  it('gives an empty graph an empty report', () => {
    expect(evaluate(graphOf([], []), 'usage').nodes.size).toBe(0);
  });
});

describe('problemColor', () => {
  it('goes from green through yellow to red', () => {
    expect(problemColor(0)).toBe('#2fbf71');
    expect(problemColor(1)).toBe('#e63946');
    expect(problemColor(0.34)).not.toBe(problemColor(0.9));
    expect(problemColor(Number.NaN)).toBe(problemColor(0));
  });
});

describe('stronglyConnected', () => {
  it('finds the cycles without overflowing on a long chain', () => {
    const ids = Array.from({ length: 20000 }, (_, i) => `n${i}`);
    const next = (id: string) => (id === 'n19999' ? [] : [`n${Number(id.slice(1)) + 1}`]);
    expect(stronglyConnected(ids, next).every((group) => group.length === 1)).toBe(true);
    expect(stronglyConnected(['a', 'b'], (id) => (id === 'a' ? ['b'] : ['a'])).some((group) => group.length === 2)).toBe(true);
  });
});
