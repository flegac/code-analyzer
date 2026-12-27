import { describe, expect, it } from 'vitest';

import { resolveMode, restorePreference } from './layout-mode';

describe('layout mode', () => {
  it('follows the screen when automatic', () => {
    expect(resolveMode('auto', true)).toBe('mobile');
    expect(resolveMode('auto', false)).toBe('desktop');
  });

  it('keeps the chosen layout whatever the screen', () => {
    expect(resolveMode('desktop', true)).toBe('desktop');
    expect(resolveMode('mobile', false)).toBe('mobile');
  });

  it('falls back to automatic on a bad saved value', () => {
    expect(restorePreference('mobile')).toBe('mobile');
    expect(restorePreference('tablet')).toBe('auto');
    expect(restorePreference(null)).toBe('auto');
  });
});
