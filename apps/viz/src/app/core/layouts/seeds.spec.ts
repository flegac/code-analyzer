import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { FILTER_PRESETS } from '../pipeline/filter-presets';
import { definitionOf } from '../pipeline/registry';
import { DEFAULT_CLUSTER_STATE } from '../cluster/cluster-state';
import { NODE_KINDS } from '../graph/code-graph';
import { unknownPaths } from '../util/paths';
import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG } from '../visual-config';
import { applyLayout, type LayoutDocument } from './layout-document';

const dir = fileURLToPath(new URL('../../../../../code-parser/layouts', import.meta.url));
const files = readdirSync(dir).filter((file) => file.endsWith('.yaml'));

/** The layouts the server ships must only use blocks and parameters the viewer knows. */
describe('shipped layouts', () => {
  it('are found', () => expect(files.length).toBe(3));

  it('show the same nodes and links as the filter presets of the same name', () => {
    for (const preset of FILTER_PRESETS) {
      const layout = parse(readFileSync(join(dir, `${preset.id}.yaml`), 'utf8')) as LayoutDocument;
      const kinds = (type: string) => layout.blocks?.find((block) => block.type === type)?.params?.['kinds'];
      expect(kinds('node-kinds'), preset.id).toEqual(preset.nodeKinds);
      expect(kinds('edge-kinds'), preset.id).toEqual(preset.edgeKinds);
      expect(layout.visual?.links?.hierarchy?.isVisible, preset.id).toBe(preset.hierarchyLinks);
    }
  });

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
      expect(unknownPaths(layout.visual ?? {}, DEFAULT_VISUAL_CONFIG), `${file}: visual`).toEqual([]);
      expect(unknownPaths(layout.physics ?? {}, DEFAULT_PHYSICS_CONFIG), `${file}: physics`).toEqual([]);
      expect(unknownPaths(layout.cluster ?? {}, DEFAULT_CLUSTER_STATE), `${file}: cluster`).toEqual([]);
      expect(() => applyLayout(layout, [])).not.toThrow();
    });
  }
});
