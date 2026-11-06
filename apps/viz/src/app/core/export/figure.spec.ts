import { describe, expect, it } from 'vitest';

import { type Figure, toHtml, toSvg } from './figure';

const figure: Figure = {
  width: 400,
  height: 300,
  background: '#15171c',
  title: 'a & b',
  clusters: [{ x: 200, y: 150, radius: 120, color: '#6b7a99', name: 'core <x>' }],
  links: [{ from: { x: 100, y: 100 }, to: { x: 300, y: 200 }, color: '#ff0000', width: 1, opacity: 0.8, arrow: true }],
  nodes: [
    { x: 100, y: 100, radius: 6, color: '#00ff00', label: 'parse' },
    { x: 300, y: 200, radius: 0, color: '#ffffff', label: 'Index', card: { width: 80, height: 40, stereotype: 'struct' } },
  ],
};

describe('toSvg', () => {
  it('draws the clusters, the links and the nodes, with every text escaped', () => {
    const svg = toSvg(figure);

    expect(svg).toContain('viewBox="0 0 400 300"');
    expect(svg).toContain('<title>a &amp; b</title>');
    expect(svg).toContain('core &lt;x&gt;');
    expect(svg).toContain('<line x1="100" y1="100" x2="300" y2="200"');
    expect(svg).toContain('<polygon');
    expect(svg).toContain('«struct»');
    expect(svg.indexOf('class="clusters"')).toBeLessThan(svg.indexOf('class="nodes"'));
  });
});

describe('toHtml', () => {
  it('is a page of its own holding the picture and the script to move around it', () => {
    const html = toHtml(figure);

    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<svg');
    expect(html).toContain("addEventListener('wheel'");
    expect(html).not.toMatch(/<svg[^>]* width="400"/);
  });
});
