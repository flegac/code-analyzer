import { describe, expect, it } from 'vitest';

import { type ProblemReport, ProblemIndex, levelOf } from './report';

const report: ProblemReport = {
  schema: 'problem-report/1',
  notion: 'hierarchy',
  graph: { name: 't', generatedAt: '' },
  generator: { name: 'code-parser', version: '0' },
  rules: [{ code: 'ARC001', title: 'Import cycle', summary: 'a', why: 'b', weight: 'c', needs: 'd', appliesTo: 'both' }],
  findings: [
    { code: 'ARC001', weight: 0.6, level: 'high', subject: { kind: 'link', source: 'p.m::a', target: 'p.m::b', edge: 'imports' }, message: 'part of the shortest import loop' },
    { code: 'ARC001', weight: 0.5, level: 'high', subject: { kind: 'node', id: 'p.m::a' }, message: '2 files import one another' },
  ],
  measures: { nodes: { 'p.m::a': 0.8, 'p.m::b': 0.3 }, links: [{ source: 'p.m::a', target: 'p.m::b', weight: 0.6 }] },
  summary: { nodes: 2, links: 1, findings: 2, byLevel: { high: 2 }, byCode: { ARC001: 2 } },
};

describe('ProblemIndex', () => {
  const index = new ProblemIndex(report);

  it('gives the weight of a node or a link, 0 when it has none', () => {
    expect(index.nodeWeight('p.m::a')).toBe(0.8);
    expect(index.linkWeight('p.m::a', 'p.m::b')).toBe(0.6);
    // turned round (a reading where links go the way the data does) it is the same link
    expect(index.linkWeight('p.m::b', 'p.m::a')).toBe(0.6);
    expect(index.linkWeight('p.m::a', 'p.m::zzz')).toBe(0);
    expect(index.nodeWeight('elsewhere')).toBe(0);
  });

  it('gives a folder or file the heaviest weight inside it', () => {
    expect(index.nodeWeight('p.m')).toBe(0.8);
    expect(index.nodeWeight('p')).toBe(0.8);
  });

  it('lists what was found about a node, through its links too, with the title of the rule', () => {
    const verdict = index.verdictOf('p.m::b');

    expect(verdict?.findings.map((finding) => finding.title)).toEqual(['Import cycle']);
    expect(index.verdictOf('nobody')).toBeUndefined();
  });

  it('names the level of a weight', () => {
    expect([0.1, 0.25, 0.5, 0.75, 1].map(levelOf)).toEqual(['low', 'medium', 'high', 'critical', 'critical']);
  });
});
