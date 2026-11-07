import { describe, expect, it } from 'vitest';

import { holdEachOther, holdEachOtherBy } from './enclosure';

describe('holdEachOther', () => {
  it('is true for a folder and the folders inside it, whichever the order', () => {
    expect(holdEachOther('app.core', 'app.core.render')).toBe(true);
    expect(holdEachOther('app.core.render', 'app.core')).toBe(true);
    expect(holdEachOther('src/app', 'src/app/core')).toBe(true);
  });

  it('is false for folders side by side, or whose names only start alike', () => {
    expect(holdEachOther('app.core', 'app.services')).toBe(false);
    expect(holdEachOther('app.core', 'app.core2')).toBe(false);
    expect(holdEachOther('app.core', 'app.core')).toBe(false);
  });

  it('goes by the names the ids stand for, and knows nothing of the others', () => {
    const held = holdEachOtherBy(new Map([['app_core', 'app.core'], ['app_core_render', 'app.core.render']]));
    expect(held('app_core', 'app_core_render')).toBe(true);
    expect(held('app_core', 'unknown')).toBe(false);
  });
});
