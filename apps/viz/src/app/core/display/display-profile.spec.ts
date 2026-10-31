import { describe, expect, it } from 'vitest';

import { DEFAULT_VISUAL_CONFIG } from '../visual-config';
import { applyProfile, captureProfile } from './display-profile';

describe('display profiles', () => {
  it('start from the defaults, whatever the previous look was', () => {
    const visual = applyProfile({ name: 'x', visual: { mesh: { size: 'uses' } } });
    expect(visual.mesh.size).toBe('uses');
    expect(visual.text).toEqual(DEFAULT_VISUAL_CONFIG.text);
  });

  it('round-trip through capture', () => {
    const look = { ...DEFAULT_VISUAL_CONFIG, mesh: { ...DEFAULT_VISUAL_CONFIG.mesh, color: 'problem' } };
    const profile = captureProfile('Mine', 'about', look);
    expect(profile).toEqual({ name: 'Mine', description: 'about', visual: { mesh: { color: 'problem' } } });
    expect(applyProfile(profile)).toEqual(look);
  });

  it('write an empty look for the defaults', () => {
    expect(captureProfile('Plain', undefined, DEFAULT_VISUAL_CONFIG)).toEqual({ name: 'Plain', visual: {} });
  });
});
