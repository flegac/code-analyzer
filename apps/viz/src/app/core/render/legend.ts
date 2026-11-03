import type { NodeKind } from '../graph/code-graph';
import type { VisualConfig } from '../visual-config';
import { HEAT } from './attribute-colors';
import { EDGE_COLORS } from './edge-colors';
import { type NodeShape, STYLE_LABELS, styleKey, styleOf } from './node-style';

export interface LegendSwatch {
  label: string;
  color: string;
  shape: NodeShape | 'line';
}

export interface LegendGradient {
  from: string;
  through: string;
  to: string;
  low: string;
  high: string;
}

export interface LegendSection {
  title: string;
  swatches: LegendSwatch[];
  gradient: LegendGradient | null;
  notes: string[];
}

/** What the colours, shapes and sizes of the nodes, the links and the spheres stand for in the view. */
export interface Legend {
  nodes: LegendSection;
  links: LegendSection;
  layers: string[];
}

export interface LegendInput {
  visual: VisualConfig;
  /** The sphere (1 = innermost) each kind of object is bound to, 0 for none. */
  layerOf: Readonly<Record<string, number>>;
  /** Kinds of the nodes, and of the links, in the graph shown. */
  nodeKinds: ReadonlySet<string>;
  edgeKinds: ReadonlySet<string>;
  hasHierarchyLinks: boolean;
  /** The clusters, when the nodes take the colour of theirs. */
  clusters: readonly { label: string; color: string }[];
  /** True when the clusters are sub-projects, whose links to one another have a colour of their own. */
  subProjects: boolean;
}

const METRIC_LABELS: Record<string, string> = {
  uses: 'number of uses',
  fanIn: 'number of users',
  centrality: 'centrality',
  hub: 'hub',
  problem: 'problem',
  members: 'nodes inside',
};

const EDGE_LABELS: Record<string, string> = {
  writes: 'Writes',
  reads: 'Reads',
  calls: 'Calls',
  imports: 'Imports',
  extends: 'Extends',
  implements: 'Implements',
  type_of: 'Has the type',
};

const MAX_CLUSTERS = 8;

/** Attributes whose values are names, not numbers: the colour is one per value, not a gradient. */
const CATEGORICAL = new Set(['group', 'cluster', 'kind', 'project', 'hub', 'problem', 'library']);

const metricLabel = (metric: string): string => METRIC_LABELS[metric] ?? metric;

export function buildLegend(input: LegendInput): Legend {
  return { nodes: nodesSection(input), links: linksSection(input), layers: layersOf(input) };
}

function nodesSection({ visual, nodeKinds, clusters }: LegendInput): LegendSection {
  const { types, mesh } = visual;
  const notes = mesh.size !== null ? [`Size: ${metricLabel(mesh.size)}`] : [];

  const byCluster = mesh.color === 'group' || mesh.color === 'cluster' || (mesh.color === null && types.colorBy === 'group');
  if (mesh.color !== null && !byCluster) {
    if (CATEGORICAL.has(mesh.color)) return { title: `Colour: ${metricLabel(mesh.color)}`, swatches: [], gradient: null, notes: ['One colour per value', ...notes] };
    const [from, through, to] = HEAT;
    return { title: `Colour: ${metricLabel(mesh.color)}`, swatches: [], gradient: { from, through, to, low: 'low', high: 'high' }, notes };
  }
  if (byCluster) {
    const swatches = clusters.slice(0, MAX_CLUSTERS).map(({ label, color }): LegendSwatch => ({ label, color, shape: 'sphere' }));
    if (clusters.length > MAX_CLUSTERS) swatches.push({ label: `${clusters.length - MAX_CLUSTERS} more`, color: '#6b7a99', shape: 'sphere' });
    return { title: 'Colour: cluster', swatches, gradient: null, notes };
  }

  const keys = new Set([...nodeKinds].map((kind) => styleKey(kind as NodeKind, types.merge)));
  const swatches = [...keys].flatMap((key): LegendSwatch[] => {
    const kind = [...nodeKinds].find((candidate) => styleKey(candidate as NodeKind, types.merge) === key) as NodeKind;
    const style = styleOf(types, kind);
    return [{ label: STYLE_LABELS[key] ?? key, color: style.color, shape: style.shape }];
  });
  return { title: 'Colour and shape: type', swatches, gradient: null, notes };
}

function linksSection({ visual, edgeKinds, hasHierarchyLinks, subProjects }: LegendInput): LegendSection {
  const { links } = visual;
  const swatches: LegendSwatch[] = [];
  const notes = links.widthByCount ? ['Thickness: number of uses'] : [];

  const typed = [...edgeKinds].filter((kind) => kind !== 'contains' && EDGE_COLORS[kind] !== undefined);
  for (const kind of typed) swatches.push({ label: EDGE_LABELS[kind] ?? kind, color: EDGE_COLORS[kind], shape: 'line' });
  if (hasHierarchyLinks && links.hierarchy.isVisible) swatches.push({ label: 'Contains (folder, file, class)', color: links.hierarchy.color, shape: 'line' });
  if (subProjects && links.crossProject.isVisible) swatches.push({ label: 'Between sub-projects', color: links.crossProject.color, shape: 'line' });

  const gradient = typed.length === 0 && links.relation.isVisible ? { from: links.colorLow, through: links.colorLow, to: links.colorHigh, low: 'low', high: metricLabel(links.metrics) } : null;
  return { title: 'Links', swatches, gradient, notes };
}

function layersOf({ layerOf, nodeKinds, visual }: LegendInput): string[] {
  const byLayer = new Map<number, Set<string>>();
  for (const kind of nodeKinds) {
    const layer = layerOf[kind] ?? 0;
    if (layer < 1) continue;
    const label = STYLE_LABELS[styleKey(kind as NodeKind, visual.types.merge)] ?? kind;
    byLayer.set(layer, new Set([...(byLayer.get(layer) ?? []), label]));
  }
  if (byLayer.size === 0) return ['Inner spheres: the most used, outer ones: the least used'];
  return [...byLayer].sort(([a], [b]) => a - b).map(([layer, labels]) => `Sphere ${layer}${layer === 1 ? ' (inner)' : ''}: ${[...labels].join(', ')}`);
}
