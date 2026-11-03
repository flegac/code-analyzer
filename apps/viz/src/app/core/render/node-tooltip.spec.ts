import { describe, expect, it } from 'vitest';

import { nodeTooltipHtml, shortName } from './node-tooltip';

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

  it('shows the name, the kind and where the node is, not raw json', () => {
    expect(html).toContain('run');
    expect(html).toContain('method');
    expect(html).toContain('a.b.mod::Cls');
    expect(html).not.toContain('{');
  });

  it('shows usage and place with readable labels, and leaves internals out', () => {
    expect(html).toContain('Used by');
    expect(html).toContain('physics');
    expect(html).toContain('Hub');
    expect(html).not.toContain('_internal');
    expect(html).not.toContain('relation.in');
  });

  it('escapes what comes from the code', () => {
    expect(nodeTooltipHtml({ ...input, id: 'x::<script>' })).not.toContain('<script>');
  });
});
