import { describe, expect, it } from 'vitest';

import type { CodeEdge, CodeNode } from '../../graph/model/code-graph';
import { measureGraph } from './measures';
import { graphOf } from '../../../testing/fixtures';

const node = (id: string, kind: CodeNode['kind'], extra: Partial<CodeNode> = {}): CodeNode => ({ id, kind, ...extra });
const edge = (source: string, target: string, kind: CodeEdge['kind']): CodeEdge => ({ source, target, kind });
const graph = (nodes: CodeNode[], edges: CodeEdge[] = []) => graphOf(nodes, edges, { name: 'test' });

describe('measureGraph', () => {
  it('weighs the lines of an operation against what is read at a glance', () => {
    const measured = measureGraph('lines', graph([node('a::f', 'function', { attrs: { lines: 10 } }), node('a::g', 'function', { attrs: { lines: 200 } })], []));
    expect(measured.get('a::f')?.weight).toBe(0);
    expect(measured.get('a::g')?.weight).toBe(1);
    expect(measured.get('a::g')?.text).toBe('200 lines');
  });

  it('counts the distinct things a node uses, and the ones using it', () => {
    const nodes = ['a', 'b', 'c'].map((id) => node(id, 'module'));
    const edges = [edge('a', 'b', 'imports'), edge('a', 'b', 'imports'), edge('a', 'c', 'imports'), edge('a', 'a', 'imports'), edge('a', 'c', 'contains')];
    expect(measureGraph('dependencies', graph(nodes, edges)).get('a')?.text).toBe('2 dependencies');
    expect(measureGraph('dependents', graph(nodes, edges)).get('c')?.text).toBe('1 dependent');
  });

  it('leaves out what is outside the project', () => {
    const measured = measureGraph('dependencies', graph([node('lib', 'module', { origin: 'external' })], []));
    expect(measured.has('lib')).toBe(false);
  });

  it('follows the calls from the tests to say what they reach', () => {
    const nodes = [node('t::check', 'function', { attrs: { test: true } }), node('m::used', 'function'), node('m::deep', 'function'), node('m::alone', 'function')];
    const edges = [edge('t::check', 'm::used', 'calls'), edge('m::used', 'm::deep', 'calls')];
    const measured = measureGraph('test-reach', graph(nodes, edges));
    expect(measured.get('m::deep')?.weight).toBe(0);
    expect(measured.get('m::alone')?.weight).toBe(1);
    expect(measured.has('t::check')).toBe(false);
  });

  it('gives a folder the worst of what it holds', () => {
    const nodes = [node('pkg', 'package'), node('pkg.m', 'module', { parent: 'pkg', attrs: { lines: 900 } })];
    expect(measureGraph('lines', graph(nodes, [])).get('pkg')?.weight).toBe(1);
  });
});
