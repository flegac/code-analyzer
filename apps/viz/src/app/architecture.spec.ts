import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

/** The tests run from the folder of the app (`apps/viz`). */
const root = join(process.cwd(), 'src/app');
const IMPORT = /from\s+['"](\.[^'"]+)['"]/g;

/** Every source file of the app (specs apart) with the files it imports, as paths below `app/`. */
function dependencies(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (folder: string): void => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts')) {
        const file = relative(root, path).replaceAll('\\', '/');
        const imports = [...readFileSync(path, 'utf8').matchAll(IMPORT)].map((match) => normalize(join(dirname(file), match[1])).replaceAll('\\', '/'));
        found.set(file, imports);
      }
    }
  };
  walk(root);
  return found;
}

/** `core/graph/x.ts` is in `core/graph`, `core/x.ts` in `core`, `services/x.ts` in `services`. */
const layerOf = (file: string): string => {
  const parts = file.split('/');
  return parts[0] === 'core' && parts.length > 2 ? `core/${parts[1]}` : parts[0];
};

const crossings = (from: (layer: string) => boolean, to: (layer: string) => boolean): string[] =>
  [...dependencies()].flatMap(([file, imports]) => imports.filter((target) => from(layerOf(file)) && to(layerOf(target)) && layerOf(file) !== layerOf(target)).map((target) => `${file} -> ${target}`));

/**
 * What each part of `core` (the model: no framework, no scene, no service) may import. A new edge fails the test: it is
 * a decision to take on purpose (and to write here), not a side effect. Order, from the bottom: util, graph, then the
 * parts that work on a graph, then the parts that need the shared settings (`core`, the kernel of the view settings).
 */
const CORE_MAY_IMPORT: Record<string, readonly string[]> = {
  core: ['core/graph', 'core/metrics', 'core/projects', 'core/render'],
  'core/camera': [],
  'core/catalog': [],
  'core/actions': [],
  'core/architecture': ['core/graph', 'core/projects'],
  'core/cluster': ['core/graph'],
  'core/dock': [],
  'core/editor': [],
  'core/export': [],
  'core/files': [],
  'core/filters': ['core', 'core/pipeline', 'core/util'],
  'core/forces': ['core', 'core/cluster', 'core/graph', 'core/projects'],
  'core/graph': ['core', 'core/util'],
  'core/help': [],
  'core/highlights': ['core/graph', 'core/problems'],
  'core/layout': ['core/cluster', 'core/forces', 'core/graph', 'core/projects'],
  'core/layouts': ['core', 'core/cluster', 'core/filters', 'core/pipeline', 'core/util'],
  'core/metrics': ['core/graph'],
  'core/pipeline': ['core/cluster', 'core/graph'],
  'core/problems': ['core/graph'],
  'core/report': [],
  'core/projects': ['core/cluster', 'core/graph'],
  'core/render': ['core', 'core/cluster', 'core/graph', 'core/problems', 'core/util'],
  'core/style': ['core', 'core/filters', 'core/util'],
  'core/table': [],
  'core/util': [],
};

describe('the layers of the front end', () => {
  it('keeps the model (core) free of the services and of the interface', () => {
    expect(crossings((layer) => layer.startsWith('core'), (layer) => layer === 'services' || layer === 'ui')).toEqual([]);
  });

  it('keeps the services free of the interface', () => {
    expect(crossings((layer) => layer === 'services', (layer) => layer === 'ui')).toEqual([]);
  });

  it('lets the parts of the model depend only on the parts the table below allows', () => {
    const unexpected = [...dependencies()].flatMap(([file, imports]) => {
      const from = layerOf(file);
      if (!from.startsWith('core')) return [];
      const allowed = CORE_MAY_IMPORT[from];
      return imports.filter((target) => layerOf(target).startsWith('core') && layerOf(target) !== from && !(allowed ?? []).includes(layerOf(target))).map((target) => `${file} -> ${target}`);
    });
    expect(unexpected).toEqual([]);
  });

  it('knows every part of the model', () => {
    const parts = readdirSync(join(root, 'core'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `core/${entry.name}`);
    expect(parts.filter((part) => !(part in CORE_MAY_IMPORT))).toEqual([]);
  });
});
