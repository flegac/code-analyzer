import { linkDirections } from '../../../layout/clusters/operations/link-direction';
import type { CodeEdge, CodeGraph, CodeNode, EdgeKind } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, numberParam } from '../block';
import { ancestorWhere, keepNodes, strongestEdges } from '../graph-ops';
import { addLink } from './role-links';

const USAGE_KINDS: readonly EdgeKind[] = ['imports', 'calls', 'reads', 'writes', 'type_of', 'extends', 'implements'];
const SEPARATOR = '\u0000';

type Level = 'file' | 'type' | 'member';

const isUnit = (node: CodeNode): boolean => node.kind === 'module' || node.kind === 'package';
const isCard = (node: CodeNode): boolean => node.attrs?.['stereotype'] !== undefined;

/** What draws a node at a level: the node itself, or the file that holds it. */
const shownAt = (level: Level, node: CodeNode): boolean => isUnit(node) || level === 'member' || (level === 'type' && isCard(node));

export interface StructureUsage {
  graph: CodeGraph;
  within: number;
  along: number;
  against: number;
}

/**
 * Names every use by what it says of the organisation of the project. A use inside one file, or between a folder and
 * what it holds, respects it (`within`). Between two folders or files side by side, the way most of the uses between
 * them go is the usual one (`along`) and the rare way goes against it (`against`).
 */
export function classifyStructureUsage(graph: CodeGraph, level: Level, kinds: ReadonlySet<string>, alongPerNode = 0): StructureUsage {
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const unitOf = new Map<string, string>();
  const endOf = new Map<string, string>();
  for (const node of graph.nodes) {
    const unit = node.origin === 'external' ? null : ancestorWhere(node, byId, isUnit);
    if (!unit) continue;
    unitOf.set(node.id, unit.id);
    endOf.set(node.id, shownAt(level, node) ? node.id : unit.id);
  }
  const parentOf = new Map<string, string | null>();
  for (const node of graph.nodes) if (isUnit(node)) parentOf.set(node.id, node.parent && byId.has(node.parent) ? node.parent : null);

  const uses = new Map<string, CodeEdge>();
  for (const edge of graph.edges) {
    if (!kinds.has(edge.kind)) continue;
    const from = unitOf.get(edge.source);
    const to = unitOf.get(edge.target);
    if (from === undefined || to === undefined) continue;
    const ends = { source: endOf.get(edge.source)!, target: endOf.get(edge.target)! };
    if (ends.source === ends.target) continue;
    addLink(uses, ends.source, ends.target, { ...edge, ...ends });
  }

  const directions = linkDirections(
    [...uses.values()].map((edge) => ({ source: edge.source, target: edge.target, weight: edge.count ?? 1 })),
    unitOf,
    parentOf,
    (source, target) => `${source}${SEPARATOR}${target}`,
  );
  const tally = { within: 0, along: 0, against: 0 };
  const classified = [...uses.values()].map((edge): CodeEdge => {
    const direction = directions.get(`${edge.source}${SEPARATOR}${edge.target}`);
    const kind = direction === undefined ? 'within' : direction.major ? 'along' : 'against';
    tally[kind]++;
    return { source: edge.source, target: edge.target, kind, ...(edge.count ? { count: edge.count } : {}) };
  });

  const crowded = alongPerNode > 0 ? strongestEdges(classified.filter((edge) => edge.kind === 'along'), alongPerNode) : null;
  const shown = crowded ? classified.filter((edge) => edge.kind !== 'along' || crowded.has(edge)) : classified;
  tally.along = shown.filter((edge) => edge.kind === 'along').length;

  const tree = level === 'member' ? graph : keepNodes(graph, (node) => shownAt(level, node));
  const structure = tree.edges.filter((edge) => edge.kind === 'contains');
  return { graph: { ...tree, edges: [...structure, ...shown] }, ...tally };
}

const levelOf = (value: unknown): Level => (value === 'file' || value === 'member' ? value : 'type');

const structureUsage: BlockDefinition = {
  type: 'structure-usage',
  label: 'Uses against the structure',
  group: 'transform',
  description:
    'Compares the organisation of the project with its uses. Every use (import, call, read, write...) becomes one of three links: ' +
    '`within` when it stays in one file (the code level) or goes between a folder and what it holds, `along` when it joins two folders or files side by ' +
    'side the way most of the uses between them go, `against` when it goes the rare way. The usual-way links crowd the view, so only the strongest of each node are kept (all with 0). The code inside the files is folded into its type (a card) or its file, as asked.',
  defaults: { level: 'type', kinds: USAGE_KINDS as unknown as string[], alongPerNode: 3 },
  fields: [
    {
      key: 'level',
      label: 'Drawn between',
      kind: 'select',
      options: [
        { value: 'file', label: 'Files and folders' },
        { value: 'type', label: 'Files, folders and their types' },
        { value: 'member', label: 'The code inside the files' },
      ],
    },
    { key: 'alongPerNode', label: 'Usual-way links kept per node (0: all)', kind: 'number', min: 0, max: 50, step: 1 },
    { key: 'kinds', label: 'Uses', kind: 'multi', options: USAGE_KINDS.map((kind) => ({ value: kind, label: kind })) },
  ],
  apply: (graph, params): BlockOutput => {
    const kinds = new Set(Array.isArray(params['kinds']) ? params['kinds'] : USAGE_KINDS);
    const { graph: result, within, along, against } = classifyStructureUsage(graph, levelOf(params['level']), kinds, numberParam(params, 'alongPerNode', 0));
    return { graph: result, info: `${within} within, ${along} along, ${against} against the structure` };
  },
};

export const STRUCTURE_USAGE_BLOCKS: readonly BlockDefinition[] = [structureUsage];
