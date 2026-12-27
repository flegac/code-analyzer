import { describe, expect, it } from 'vitest';

import { DEFAULT_SERVER_URL, normalise } from './server.service';

describe('normalise', () => {
  it('falls back to the server of the page when nothing is typed', () => {
    expect(normalise('  ')).toBe(DEFAULT_SERVER_URL);
  });

  it('adds the scheme and drops the trailing slash', () => {
    expect(normalise('localhost:5000/')).toBe('http://localhost:5000');
    expect(normalise('https://example.org//')).toBe('https://example.org');
  });
});
