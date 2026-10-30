import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCHEMA = 'code-graph/2';

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
};

function describeV2(id, graph) {
  const { meta = {} } = graph;
  return {
    id,
    name: meta.name ?? id,
    format: SCHEMA,
    languages: meta.languages ?? [],
    nodes: graph.nodes.length,
    edges: graph.edges.length,
    generatedAt: meta.generatedAt,
    revision: meta.revision,
  };
}

function describeLegacy(id, file, relation) {
  const ids = new Set();
  let edges = 0;
  for (const [source, targets] of Object.entries(relation)) {
    ids.add(source);
    targets.forEach((target) => ids.add(target));
    edges += targets.length;
  }
  return {
    id,
    name: id,
    format: 'legacy',
    languages: [],
    nodes: ids.size,
    edges,
    generatedAt: statSync(file).mtime.toISOString(),
  };
}

/** One entry per folder of `projectsDir` holding a `graph.json` (v2) or a `relation.json` (v1), newest first. */
export function buildCatalog(projectsDir) {
  const projects = [];
  for (const entry of readdirSync(projectsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = join(projectsDir, entry.name);
    const config = readJson(join(dir, 'config.json')) ?? {};

    const graph = readJson(join(dir, `${config.graph ?? 'graph'}.json`));
    if (graph?.schema === SCHEMA && Array.isArray(graph.nodes) && Array.isArray(graph.edges)) {
      projects.push(describeV2(entry.name, graph));
      continue;
    }

    const relationFile = join(dir, `${config.relation ?? 'relation'}.json`);
    const relation = existsSync(relationFile) ? readJson(relationFile) : null;
    if (relation) projects.push(describeLegacy(entry.name, relationFile, relation));
  }

  projects.sort((a, b) => (b.generatedAt ?? '').localeCompare(a.generatedAt ?? '') || a.name.localeCompare(b.name));
  return { projects };
}

export function writeCatalog(projectsDir, target) {
  const catalog = buildCatalog(projectsDir);
  writeFileSync(target, `${JSON.stringify(catalog, null, 2)}\n`);
  return catalog;
}

function printCatalog({ projects }) {
  if (projects.length === 0) {
    console.log('No graph found. Run "just parse".');
    return;
  }
  const rows = projects.map((p) => [p.id, p.format, String(p.nodes), String(p.edges), p.languages.join(','), p.generatedAt?.slice(0, 16) ?? '']);
  const header = ['project', 'format', 'nodes', 'edges', 'languages', 'generated'];
  const widths = header.map((title, i) => Math.max(title.length, ...rows.map((row) => row[i].length)));
  const line = (cells) => cells.map((cell, i) => cell.padEnd(widths[i])).join('  ').trimEnd();
  console.log([line(header), ...rows.map(line)].join('\n'));
}

const isMain = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  const dir = resolve(process.argv[2] ?? 'data/projects');
  printCatalog(buildCatalog(dir));
}
