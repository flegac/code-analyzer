import { describe, expect, it } from 'vitest';

import type { Digest, DigestFinding } from './digest';
import { toMarkdown } from './markdown';
import { toPrompt } from './prompt';
import { DEFAULT_REPORT_FILTER, buildReport, combined, filterFindings } from './report-model';

const node = (id: string): DigestFinding['subject'] => ({ kind: 'node', id });
const finding = (code: string, lens: string, weight: number, level: DigestFinding['level'], subject: DigestFinding['subject'], message = 'a message'): DigestFinding => ({ code, lens, weight, level, subject, message });

const digest: Digest = {
  schema: 'problem-digest/1',
  project: { name: 'demo', revision: 'abc', generatedAt: '2026-11-04', languages: ['python'] },
  audited: { nodes: 10, links: 20 },
  lenses: ['structure', 'data-oriented'],
  rules: [
    { code: 'ARC001', lens: 'structure', title: 'Import cycle', summary: 'Files that import one another.', why: 'Circular.', weight: '0.5', fix: 'Cut the loop.', ignore: 'Never.', count: 3, worst: 0.9 },
    { code: 'DOP001', lens: 'data-oriented', title: 'Data written from outside its type', summary: 'Outsiders write it.', why: 'No owner.', weight: '0.3 per writer', fix: 'Add a method.', ignore: 'Builders.', count: 1, worst: 0.6 },
  ],
  findings: [
    finding('ARC001', 'structure', 0.9, 'critical', node('a.m')),
    { ...finding('DOP001', 'data-oriented', 0.6, 'high', node('a.m'), 'writes from outside'), involves: [{ id: 'b.m', role: 'writes defs' }] },
    finding('ARC001', 'structure', 0.4, 'medium', { kind: 'link', source: 'b.m', target: 'a.m', edge: 'imports' }),
    finding('ARC001', 'structure', 0.1, 'low', node('c.m'), 'closes a | cycle'),
  ],
  nodes: {
    'a.m': { kind: 'module', file: 'src/a.py', line: 1, endLine: 30, usedBy: 7, uses: 2 },
    'b.m': { kind: 'module', file: 'src/b.py', line: 1, usedBy: 0, uses: 1 },
    'c.m': { kind: 'module', usedBy: 0, uses: 0 },
  },
};

describe('combined', () => {
  it('adds weights up without passing 1', () => {
    expect(combined([0.5, 0.5])).toBeCloseTo(0.75);
    expect(combined([1, 1])).toBe(1);
  });
});

describe('filterFindings', () => {
  it('keeps what reaches the level, the lenses and the rules asked', () => {
    expect(filterFindings(digest, { ...DEFAULT_REPORT_FILTER, minLevel: 'high' })).toHaveLength(2);
    expect(filterFindings(digest, { ...DEFAULT_REPORT_FILTER, lenses: ['data-oriented'] })).toHaveLength(1);
    expect(filterFindings(digest, { ...DEFAULT_REPORT_FILTER, codes: ['ARC001'] })).toHaveLength(3);
  });

  it('looks for a word in the subject, the place, the code and the message', () => {
    expect(filterFindings(digest, { ...DEFAULT_REPORT_FILTER, text: 'src/b.py' })).toHaveLength(1);
    expect(filterFindings(digest, { ...DEFAULT_REPORT_FILTER, text: 'DOP001' })).toHaveLength(1);
    expect(filterFindings(digest, { ...DEFAULT_REPORT_FILTER, text: 'nothing like it' })).toHaveLength(0);
  });
});

describe('buildReport', () => {
  const model = buildReport(digest, DEFAULT_REPORT_FILTER);

  it('ranks the nodes by what all their findings weigh together, with their place and use', () => {
    expect(model.nodes.map((row) => row.label)).toEqual(['a.m', 'c.m']);
    expect(model.nodes[0]).toMatchObject({ rank: 1, where: 'src/a.py:1-30', usedBy: 7, uses: 2, codes: ['ARC001', 'DOP001'] });
    expect(model.nodes[0].weight).toBeCloseTo(0.96);
  });

  it('ranks the links apart, with the place of their source', () => {
    expect(model.links).toHaveLength(1);
    expect(model.links[0]).toMatchObject({ label: 'b.m -> a.m (imports)', where: 'src/b.py:1' });
  });

  it('adds up the weight of every file', () => {
    expect(model.files.map((row) => row.file)).toEqual(['src/a.py', 'src/b.py']);
  });

  it('counts the findings by level, the critical first', () => {
    expect(model.severity.map((row) => [row.level, row.count])).toEqual([['critical', 1], ['high', 1], ['medium', 1], ['low', 1]]);
  });

  it('cuts the lists to the sizes asked and says how many are left out', () => {
    const cut = buildReport(digest, { ...DEFAULT_REPORT_FILTER, top: 1, perRule: 1 });
    expect(cut.nodes).toHaveLength(1);
    const section = cut.sections.find((candidate) => candidate.rule.code === 'ARC001')!;
    expect(section.findings).toHaveLength(1);
    expect(section.more).toBe(1);
  });

  it('lists the node findings of a rule, not the links that only mark them', () => {
    const section = model.sections.find((candidate) => candidate.rule.code === 'ARC001')!;
    expect(section.findings.map((row) => row.subject)).toEqual(['a.m', 'c.m']);
  });

  it('shows how many of the findings of a rule the filter keeps', () => {
    const filtered = buildReport(digest, { ...DEFAULT_REPORT_FILTER, minLevel: 'medium' });
    expect(filtered.rules.find((rule) => rule.code === 'ARC001')).toMatchObject({ shown: 2, count: 3 });
    expect(filtered.shown).toBe(3);
  });
});

describe('toMarkdown', () => {
  const text = toMarkdown(buildReport(digest, DEFAULT_REPORT_FILTER));

  it('writes headings and tables a language model reads easily', () => {
    expect(text.startsWith('# Design problems report\n')).toBe(true);
    for (const heading of ['## Severity', '## Rules (heaviest first)', '## Top nodes', '## Top links', '## Hotspot files', '## ARC001 · Import cycle', '## Glossary']) expect(text).toContain(heading);
    expect(text).toContain('| # | weight | node | where | used by | uses | codes |');
    expect(text).toContain('| 1 | 0.96 | `a.m` | `src/a.py:1-30` | 7 | 2 | ARC001 DOP001 |');
  });

  it('writes each finding with its message, and the nodes that take part in it with their part', () => {
    expect(text).toContain('- **Fix**: Cut the loop.');
    expect(text).toContain('- **Leave it when**: Never.');
    expect(text).toContain('1. **0.60 high** · `a.m` (module) · `src/a.py:1-30`\n   writes from outside\n   - `b.m` (module) `src/b.py:1` · writes defs');
  });

  it('keeps a bar inside a cell from cutting the table', () => {
    expect(text).toContain('closes a \\| cycle');
  });

  it('says what the filter left out', () => {
    expect(toMarkdown(buildReport(digest, { ...DEFAULT_REPORT_FILTER, text: 'zzz' }))).toContain('**Findings shown**: 0 of 4');
  });
});

describe('toPrompt', () => {
  const text = toPrompt(buildReport(digest, DEFAULT_REPORT_FILTER));

  it('asks for a minimal fix and lists the findings under their rule with the fix to apply', () => {
    expect(text.startsWith('Fix the design problems of demo (revision abc).')).toBe(true);
    expect(text).toContain('## ARC001 — Import cycle (3 findings)');
    expect(text).toContain('Fix: Cut the loop.');
    expect(text).toContain('- 0.90 critical: a.m · src/a.py:1-30 — a message');
    expect(text).toContain('with b.m (writes defs)');
  });

  it('leaves out the rankings, the glossary and the long explanations of the report', () => {
    expect(text).not.toContain('## Glossary');
    expect(text).not.toContain('## Top nodes');
    expect(text).not.toContain('**Why**:');
    expect(text.length).toBeLessThan(toMarkdown(buildReport(digest, DEFAULT_REPORT_FILTER)).length / 2);
  });

  it('says when a rule has more findings than the prompt lists', () => {
    const cut = toPrompt(buildReport(digest, { ...DEFAULT_REPORT_FILTER, perRule: 1 }));
    expect(cut).toContain('… and 1 more');
  });
});
