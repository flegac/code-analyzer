import { describe, expect, it } from 'vitest';

import { type Finding, type ProblemReport } from './report';
import { restrictReport } from './restrict';

const finding = (code: string, weight: number, subject: Finding['subject']): Finding => ({ code, weight, level: 'high', subject, message: '' });

const report: ProblemReport = {
  schema: 'problem-report/1',
  notion: 'hierarchy',
  graph: { name: 'x', generatedAt: '' },
  generator: { name: 'x', version: '1' },
  rules: [],
  findings: [
    finding('ARC001', 0.9, { kind: 'node', id: 'a' }),
    finding('ARC005', 0.6, { kind: 'link', source: 'a', target: 'b', edge: 'imports' }),
    finding('ARC006', 0.4, { kind: 'node', id: 'c' }),
  ],
  measures: { nodes: { a: 0.9, b: 0.6, c: 0.4 }, links: [{ source: 'a', target: 'b', weight: 0.6 }] },
  summary: { nodes: 3, links: 1, findings: 3, byLevel: {}, byCode: {} },
};

describe('restrictReport', () => {
  it('keeps the report when no rule is chosen', () => {
    expect(restrictReport(report, undefined)).toBe(report);
  });

  it('keeps only the findings of the chosen rules, and weighs by them alone', () => {
    const only = restrictReport(report, ['ARC005']);
    expect(only.findings).toHaveLength(1);
    expect(only.measures.nodes).toEqual({ a: 0.6, b: 0.6 });
    expect(only.measures.links).toEqual([{ source: 'a', target: 'b', weight: 0.6 }]);
  });
});
