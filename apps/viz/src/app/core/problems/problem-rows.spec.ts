import { describe, expect, it } from 'vitest';

import { PAGE, type ProblemFilter, fileOf, groupKey, problemRows } from './problem-rows';
import { LEVELS, type ShownFinding } from './report';

const node = (id: string, weight: number, code = 'ARC004'): ShownFinding => ({ code, title: code === 'ARC004' ? 'Imports a lot' : 'Cycle', weight, level: 'high', subject: { kind: 'node', id }, message: `about ${id}` });
const link = (source: string, target: string, weight: number): ShownFinding => ({ code: 'ARC005', title: 'Against the grain', weight, level: 'high', subject: { kind: 'link', source, target, edge: 'imports' }, message: 'against' });
const all: ProblemFilter = { levels: new Set(LEVELS), nodes: true, links: true, words: '' };
const labels = (rows: ReturnType<typeof problemRows>) => rows.flatMap((row) => (row.type === 'group' ? [[row.label, row.count, row.worst]] : []));
const ids = (rows: ReturnType<typeof problemRows>) => rows.flatMap((row) => (row.type === 'item' && row.finding.subject.kind === 'node' ? [row.finding.subject.id] : []));

describe('problemRows', () => {
  const findings = [link('a.ts', 'b.ts', 0.9), node('hub.ts', 0.8), node('big.ts', 0.7), link('c.ts', 'd.ts', 0.6)];

  it('makes a row per rule, the one with the heaviest finding first, with its count', () => {
    expect(labels(problemRows(findings, 'rule', all, new Set(), new Map()))).toEqual([['ARC005 · Against the grain', 2, 0.9], ['ARC004 · Imports a lot', 2, 0.8]]);
  });

  it('lists the findings of the groups that are open, heaviest first', () => {
    const rows = problemRows(findings, 'rule', all, new Set([groupKey('ARC004 · Imports a lot')]), new Map());
    expect(ids(rows)).toEqual(['hub.ts', 'big.ts']);
  });

  it('makes a row per file, a link counting for the files of both its ends', () => {
    const rows = problemRows(findings, 'file', all, new Set(), new Map());
    expect(labels(rows).map(([label]) => label)).toEqual(['a.ts', 'b.ts', 'hub.ts', 'big.ts', 'c.ts', 'd.ts']);
  });

  it('finds the file of a member by what comes before the separator', () => {
    expect(fileOf('src/a.ts::Type/method')).toBe('src/a.ts');
    expect(fileOf('src/a.ts')).toBe('src/a.ts');
  });

  it('lists the findings alone without grouping', () => {
    const rows = problemRows(findings, 'none', all, new Set(), new Map());
    expect(rows.every((row) => row.type === 'item')).toBe(true);
    expect(rows).toHaveLength(4);
  });

  it('keeps the levels, the nodes or the links only, and what the words find', () => {
    const open = new Set([groupKey('ARC004 · Imports a lot'), groupKey('ARC005 · Against the grain')]);
    expect(labels(problemRows(findings, 'rule', { ...all, links: false }, open, new Map())).map(([label]) => label)).toEqual(['ARC004 · Imports a lot']);
    expect(ids(problemRows(findings, 'rule', { ...all, words: 'BIG' }, open, new Map()))).toEqual(['big.ts']);
    expect(problemRows(findings, 'none', { ...all, levels: new Set(['low']) }, open, new Map())).toEqual([]);
  });

  it('shows a page of each group and asks for more', () => {
    const many = Array.from({ length: PAGE + 20 }, (_, i) => node(`n${i}.ts`, 0.9 - i / 1000));
    const group = 'ARC004 · Imports a lot';
    const first = problemRows(many, 'rule', all, new Set([groupKey(group)]), new Map());
    expect(first.filter((row) => row.type === 'item')).toHaveLength(PAGE);
    expect(first.at(-1)).toMatchObject({ type: 'more', left: 20 });
    expect(problemRows(many, 'rule', all, new Set([groupKey(group)]), new Map([[group, PAGE]])).at(-1)?.type).toBe('item');
  });
});
