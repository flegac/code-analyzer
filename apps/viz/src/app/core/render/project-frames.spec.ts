import chroma from 'chroma-js';
import { describe, expect, it } from 'vitest';

import { framePalette } from './project-frames';

describe('framePalette', () => {
  it('gives a vault cluster the colour of what it holds, with a darker title band', () => {
    const link = framePalette('#ff5c7a');
    expect(link.frame).toBe('#ff5c7a');
    expect(chroma(link.band).luminance()).toBeLessThan(chroma(link.frame).luminance());

    const hub = framePalette('#4f8cff');
    expect(hub.frame).toBe('#4f8cff');
    expect(hub.band).not.toBe(link.band);
  });
});
