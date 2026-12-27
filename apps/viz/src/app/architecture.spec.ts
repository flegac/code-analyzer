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

/** The domain of a file: the first folder, `views` being two (its model is below the layout, its operations above). */
const domainOf = (file: string): string => {
  const parts = file.split('/');
  return parts[0] === 'views' && parts.length > 2 ? `views/${parts[1]}` : parts[0];
};

/** `ui` and `services` folders are the technical layers on top; everything else is pure code (model and operations). */
const layerOf = (file: string): 'ui' | 'services' | 'pure' => {
  const folders = file.split('/').slice(0, -1);
  return folders.includes('ui') ? 'ui' : folders.includes('services') ? 'services' : 'pure';
};

const crossings = (from: (file: string) => boolean, to: (file: string) => boolean): string[] =>
  [...dependencies()].flatMap(([file, imports]) => imports.filter((target) => from(file) && to(target)).map((target) => `${file} -> ${target}`));

/** The files of `app/` itself only assemble the application: they are in no domain. */
const inDomain = (file: string): boolean => file.includes('/');

/**
 * What the pure code of each domain may import from the pure code of the others, from the bottom up. A new edge fails
 * the test: it is a decision to take on purpose (and to write here), not a side effect. The `services` and `ui` of the
 * domains read one another (the open project, the API, the panels) and are only bound by the layers.
 */
const PURE_MAY_IMPORT: Record<string, readonly string[]> = {
  shared: [],
  graph: ['shared'],
  analysis: ['graph'],
  'views/model': ['shared', 'graph', 'analysis'],
  layout: ['graph', 'views/model'],
  'views/operations': ['shared', 'graph', 'views/model', 'layout'],
  scene: ['shared', 'graph', 'analysis', 'views/model', 'layout'],
  architecture: ['graph', 'layout'],
  workspace: [],
  shell: [],
};

describe('the structure of the front end', () => {
  it('keeps the pure code free of the services and of the interface', () => {
    expect(crossings((file) => inDomain(file) && layerOf(file) === 'pure', (file) => layerOf(file) !== 'pure')).toEqual([]);
  });

  it('keeps the services free of the interface', () => {
    expect(crossings((file) => layerOf(file) === 'services', (file) => layerOf(file) === 'ui')).toEqual([]);
  });

  it('lets the pure code of a domain depend only on the domains the table above allows', () => {
    const unexpected = [...dependencies()].flatMap(([file, imports]) => {
      if (!inDomain(file) || layerOf(file) !== 'pure') return [];
      const from = domainOf(file);
      return imports
        .filter((target) => inDomain(target) && domainOf(target) !== from && !PURE_MAY_IMPORT[from]?.includes(domainOf(target)))
        .map((target) => `${file} -> ${target}`);
    });
    expect(unexpected).toEqual([]);
  });

  it('has no cycle between files, type imports included', () => {
    const graph = new Map([...dependencies()].map(([file, imports]) => [file.replace(/\.ts$/, ''), imports]));
    const done = new Set<string>();
    const cycles: string[] = [];
    const visit = (file: string, path: readonly string[]): void => {
      if (path.includes(file)) cycles.push([...path.slice(path.indexOf(file)), file].join(' -> '));
      if (path.includes(file) || done.has(file)) return;
      for (const target of graph.get(file) ?? []) visit(target, [...path, file]);
      done.add(file);
    };
    for (const file of graph.keys()) visit(file, []);
    expect(cycles).toEqual([]);
  });

  it('knows every domain', () => {
    const domains = [...dependencies().keys()].filter((file) => inDomain(file) && layerOf(file) === 'pure').map(domainOf);
    expect([...new Set(domains)].filter((domain) => !(domain in PURE_MAY_IMPORT))).toEqual([]);
  });
});
