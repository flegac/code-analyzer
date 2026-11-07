import { describe, expect, it } from 'vitest';

import { PAGE, errorRows, groupKey } from './error-rows';
import type { ShownFinding } from './report';

const node = (id: string, weight: number, code = 'ARC004'): ShownFinding => ({ code, title: code === 'ARC004' ? 'Imports a lot' : 'Cycle', weight, level: 'high', subject: { kind: 'node', id }, message: `about ${id}` });
const link = (source: string, target: string, weight: number): ShownFinding => ({ code: 'ARC005', title: 'Against the grain', weight, level: 'high', subject: { kind: 'link', source, target, edge: 'imports' }, message: 'against' });
const all = { nodes: true, links: true, words: '' };

describe('errorRows', () => {
  const findings = [link('a.ts', 'b.ts', 0.9), node('hub.ts', 0.8), node('big.ts', 0.7), link('c.ts', 'd.ts', 0.6)];

  it('makes a row per rule, the one with the heaviest finding first, with its count', () => {
    const rows = errorRows(findings, all, new Set(), new Map());
    expect(rows.map((row) => row.type === 'group' && [row.code, row.count, row.worst])).toEqual([['ARC005', 2, 0.9], ['ARC004', 2, 0.8]]);
  });

  it('lists the findings of the rules that are open, heaviest first', () => {
    const rows = errorRows(findings, all, new Set([groupKey('ARC004')]), new Map());
    expect(rows.filter((row) => row.type === 'item').map((row) => row.type === 'item' && row.finding.subject.kind === 'node' && row.finding.subject.id)).toEqual(['hub.ts', 'big.ts']);
  });

  it('keeps the nodes or the links only, and what the words find', () => {
    const open = new Set([groupKey('ARC004'), groupKey('ARC005')]);
    expect(errorRows(findings, { ...all, links: false }, open, new Map()).some((row) => row.code === 'ARC005')).toBe(false);
    expect(errorRows(findings, { ...all, words: 'BIG' }, open, new Map()).filter((row) => row.type === 'item')).toHaveLength(1);
  });

  it('shows a page of each rule and asks for more', () => {
    const many = Array.from({ length: PAGE + 20 }, (_, i) => node(`n${i}.ts`, 0.9 - i / 1000));
    const open = new Set([groupKey('ARC004')]);
    const first = errorRows(many, all, open, new Map());
    expect(first.filter((row) => row.type === 'item')).toHaveLength(PAGE);
    expect(first.at(-1)).toMatchObject({ type: 'more', left: 20 });
    expect(errorRows(many, all, open, new Map([['ARC004', PAGE]])).at(-1)?.type).toBe('item');
  });
});
