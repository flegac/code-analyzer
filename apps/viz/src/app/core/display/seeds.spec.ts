import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { DEFAULT_VISUAL_CONFIG } from '../visual-config';
import { type DisplayProfile, applyProfile } from './display-profile';

const dir = fileURLToPath(new URL('../../../../../code-parser/display-profiles', import.meta.url));
const files = readdirSync(dir).filter((file) => file.endsWith('.yaml'));

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The paths of `patch` the visual configuration has no setting for. */
function unknownPaths(patch: Record<string, unknown>, base: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(patch).flatMap(([key, value]) => {
    const path = `${prefix}${key}`;
    if (!(key in base)) return [path];
    const known = base[key];
    return isObject(value) && isObject(known) ? unknownPaths(value, known, `${path}.`) : [];
  });
}

/** The profiles the server ships must only set what the viewer has a setting for. */
describe('shipped display profiles', () => {
  it('are found', () => expect(files.length).toBe(10));

  for (const file of files) {
    it(`${file} only sets known settings and applies`, () => {
      const profile = parse(readFileSync(join(dir, file), 'utf8')) as DisplayProfile;
      expect(profile.name).toBeTruthy();
      expect(unknownPaths(profile.visual, DEFAULT_VISUAL_CONFIG as unknown as Record<string, unknown>)).toEqual([]);
      expect(() => applyProfile(profile)).not.toThrow();
    });
  }
});
