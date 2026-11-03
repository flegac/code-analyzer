import { afterEach, describe, expect, it } from 'vitest';

import { CodeViewer } from './code-viewer';

const FILE = Array.from({ length: 40 }, (_, index) => `line_${index + 1} = ${index + 1}`).join('\n');

describe('CodeViewer', () => {
  let viewer: CodeViewer | null = null;
  const host = document.createElement('div');

  afterEach(() => {
    viewer?.destroy();
    viewer = null;
    host.replaceChildren();
  });

  it('shows the file from its first line and puts the lines of the node forward', () => {
    viewer = new CodeViewer(host);
    viewer.show(FILE, 'python', { from: 10, to: 12 });
    expect(host.querySelector('.cm-content')?.textContent).toContain('line_1 =');
    const marked = [...host.querySelectorAll('.cm-focused-lines')].map((line) => line.textContent);
    expect(marked).toEqual(['line_10 = 10', 'line_11 = 11', 'line_12 = 12']);
  });

  it('cannot be edited', () => {
    viewer = new CodeViewer(host);
    viewer.show(FILE, 'python', null);
    expect(host.querySelector('.cm-content')?.getAttribute('contenteditable')).toBe('false');
    expect(host.querySelectorAll('.cm-focused-lines')).toHaveLength(0);
  });
});
