import { describe, expect, it } from 'vitest';

import { nodeFacts, nodeTooltipHtml, shortName } from './node-tooltip';

const input = { id: 'a.b.mod::Cls/run', info: { kind: 'method', cluster: 'physics', fanIn: 4, hub: 'hub', lines: 12, _internal: 1, 'relation.in': 3 }, users: 4, used: 2, accent: '#ff0000' };

describe('shortName', () => {
  it('is the last part of an id', () => {
    expect(shortName('a.b.mod::Cls/run')).toBe('run');
    expect(shortName('a.b.mod::fn')).toBe('fn');
    expect(shortName('a.b.mod')).toBe('mod');
  });
});

describe('nodeTooltipHtml', () => {
  const html = nodeTooltipHtml(input);

  it('is short: the name, the kind, where the node is and how it is used', () => {
    expect(html).toContain('run');
    expect(html).toContain('method');
    expect(html).toContain('a.b.mod::Cls');
    expect(html).toContain('Used by 4 · uses 2');
    expect(html).not.toContain('{');
    expect(html).not.toContain('physics');
    expect(html).not.toContain('Hub');
  });

  it('shows the worst design problem only, with how many more there are', () => {
    const finding = (title: string, weight: number) => ({ code: 'USE001', weight, level: 'high' as const, subject: { kind: 'node' as const, id: 'a' }, message: 'm', title });
    const withProblems = nodeTooltipHtml({ ...input, problems: { weight: 0.8, findings: [finding('Hub', 0.8), finding('Dead code', 0.4)] } });
    expect(withProblems).toContain('0.80');
    expect(withProblems).toContain('Hub');
    expect(withProblems).toContain('+1 more');
    expect(withProblems).not.toContain('Dead code');
  });

  it('escapes what comes from the code', () => {
    expect(nodeTooltipHtml({ ...input, id: 'x::<script>' })).not.toContain('<script>');
  });
});

describe('nodeFacts', () => {
  const facts = nodeFacts(input);

  it('labels how the node is used and where it stands, and leaves internals out', () => {
    expect(facts.usage.map((row) => row.label)).toContain('Used by');
    expect(facts.usage.map((row) => row.label)).toContain('Hub');
    expect(facts.place.map((row) => row.value)).toContain('physics');
    expect([...facts.usage, ...facts.place, ...facts.other].map((row) => row.label).join()).not.toContain('internal');
  });
});
