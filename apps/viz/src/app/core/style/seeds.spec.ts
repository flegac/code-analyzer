import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { unknownPaths } from '../util/paths';
import { DEFAULT_VISUAL_CONFIG } from '../visual-config';
import { type StyleProfile, applyProfile } from './style-profile';

const dir = fileURLToPath(new URL('../../../../../code-parser/styles', import.meta.url));
const files = readdirSync(dir).filter((file) => file.endsWith('.yaml'));

/** The profiles the server ships must only set what the viewer has a setting for. */
describe('shipped display profiles', () => {
  it('are found', () => expect(files).toContain('structure.yaml'));

  for (const file of files) {
    it(`${file} only sets known settings and applies`, () => {
      const profile = parse(readFileSync(join(dir, file), 'utf8')) as StyleProfile;
      expect(profile.name).toBeTruthy();
      expect(unknownPaths(profile.visual, DEFAULT_VISUAL_CONFIG)).toEqual([]);
      expect(profile.visual.text?.isVisible).toBeUndefined();
      expect(profile.visual.links?.hierarchy?.isVisible).toBeUndefined();
      expect(() => applyProfile(profile)).not.toThrow();
    });
  }
});
