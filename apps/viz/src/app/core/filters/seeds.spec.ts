import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { NODE_KINDS } from '../graph/code-graph';
import { definitionOf } from '../pipeline/registry';
import { type FilterDocument, applyFilter } from './filter-document';

const root = fileURLToPath(new URL('../../../../../code-parser', import.meta.url));
const dir = join(root, 'filters');
const files = readdirSync(dir).filter((file) => file.endsWith('.yaml'));

/** Every filter and style shipped is a reading of the code that has a placement of the same name (a placement can also stand on a filter of another reading). */
describe('shipped templates', () => {
  it('have a placement for each filter and style', () => {
    const ids = (folder: string) => readdirSync(join(root, folder)).filter((file) => file.endsWith('.yaml')).map((file) => file.replace('.yaml', '')).sort();
    expect(ids('layouts')).toEqual(expect.arrayContaining(ids('filters')));
    expect(ids('layouts')).toEqual(expect.arrayContaining(ids('styles')));
  });
});

describe('shipped filters', () => {
  it('are found', () => expect(files).toContain('dead-code.yaml'));

  it('show the hierarchy links only for the readings that draw the folders', () => {
    const hierarchyLinks = files.filter((file) => (parse(readFileSync(join(dir, file), 'utf8')) as FilterDocument).hierarchyLinks).map((file) => file.replace('.yaml', ''));
    expect(hierarchyLinks).toEqual(['dead-code', 'field-affinity', 'structure']);
  });

  for (const file of files) {
    it(`${file} only uses known kinds and blocks, and applies`, () => {
      const filter = parse(readFileSync(join(dir, file), 'utf8')) as FilterDocument;
      expect(filter.name).toBeTruthy();
      expect(filter.nodeKinds.length).toBeGreaterThan(0);
      expect(filter.edgeKinds.length).toBeGreaterThan(0);
      for (const kind of filter.nodeKinds) expect(NODE_KINDS).toContain(kind);
      for (const block of filter.blocks ?? []) expect(definitionOf(block.type), `${file}: ${block.type}`).toBeDefined();
      expect(() => applyFilter(filter, [], { nodes: filter.nodeKinds, edges: filter.edgeKinds })).not.toThrow();
    });
  }
});
