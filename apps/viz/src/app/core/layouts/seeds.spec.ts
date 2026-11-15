import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { definitionOf } from '../pipeline/registry';
import { DEFAULT_CLUSTER_STATE } from '../cluster/cluster-state';
import { NODE_KINDS } from '../graph/code-graph';
import { unknownPaths } from '../util/paths';
import { DEFAULT_PHYSICS_CONFIG } from '../visual-config';
import { applyLayout, type LayoutDocument } from './layout-document';

const dir = fileURLToPath(new URL('../../../../../code-parser/layouts', import.meta.url));
const files = readdirSync(dir).filter((file) => file.endsWith('.yaml'));

/** The layouts the server ships must only use blocks and parameters the viewer knows. */
describe('shipped placements', () => {
  it('are found', () => expect(files).toContain('structure.yaml'));

  for (const file of files) {
    it(`${file} only uses known blocks and applies`, () => {
      const layout = parse(readFileSync(join(dir, file), 'utf8')) as LayoutDocument;
      expect(layout.name).toBeTruthy();
      for (const block of layout.blocks ?? []) {
        const definition = definitionOf(block.type);
        expect(definition, `${file}: ${block.type}`).toBeDefined();
        for (const key of Object.keys(block.params ?? {})) {
          expect(definition?.fields.map((f) => f.key), `${file}: ${block.type}.${key}`).toContain(key);
        }
      }
      for (const kind of Object.keys(layout.physics?.constraints?.layerOf ?? {})) expect(NODE_KINDS).toContain(kind);
      expect(Object.keys(layout), file).not.toContain('visual');
      expect(layout.blocks?.map((block) => block.type) ?? [], file).not.toContain('node-kinds');
      expect(unknownPaths(layout.physics ?? {}, DEFAULT_PHYSICS_CONFIG), `${file}: physics`).toEqual([]);
      expect(unknownPaths(layout.cluster ?? {}, DEFAULT_CLUSTER_STATE), `${file}: cluster`).toEqual([]);
      expect(() => applyLayout(layout, [])).not.toThrow();
    });
  }
});
