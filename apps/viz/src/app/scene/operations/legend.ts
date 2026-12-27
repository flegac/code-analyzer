import type { NodeKind } from '../../graph/model/code-graph';
import type { VisualConfig } from '../../views/model/visual-config';
import { FLOW_COLORS, FLOW_STOPS } from '../../layout/clusters/operations/group-colors';
import { FLOW, HEAT, VAULT_COLORS, satelliteColor } from '../nodes/attribute-colors';
import { PROBLEM_GRADIENT } from '../../analysis/operations/problem-color';
import { REFERENCE_COLORS, edgeColor } from '../links/edge-colors';
import { type NodeShape, STYLE_LABELS, styleKey } from '../../views/model/node-style';

export interface LegendSwatch {
  label: string;
  color: string;
  shape: NodeShape | 'line';
}

export interface LegendGradient {
  from: string;
  through: string;
  to: string;
  /** The steps between, when the gradient has more than three: the very colours the clusters take along it. */
  stops?: readonly string[];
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
  /** The highlight the colours show, none when they do not: what it is, what its ends mean, and whether links follow. */
  problems?: { name: string; low: string; high: string; description: string; links: boolean } | null;
  /** The graph is the data model of a database: tables in spheres, references between them. */
  dataModel?: boolean;
  /** The tables are told apart as the hubs, links and satellites of a Data Vault. */
  vault?: boolean;
}

const METRIC_LABELS: Record<string, string> = {
  uses: 'number of uses',
  fanIn: 'number of users',
  centrality: 'centrality',
  hub: 'hub',
  problem: 'problem',
  members: 'nodes inside',
  stage: 'stage in the data flow',
};

/** How a kind of link is named in the legend. */
export const EDGE_LABELS: Record<string, string> = {
  writes: 'Writes',
  reads: 'Reads',
  read_by: 'Is read by (the data goes to its reader)',
  calls: 'Calls',
  imports: 'Imports',
  extends: 'Extends',
  implements: 'Implements',
  type_of: 'Has the type',
  uses: 'Uses the API',
  backs: 'Implementation of the API',
  within: 'Use inside the structure (same file, or folder and what it holds)',
  along: 'Use between neighbours, the usual way',
  against: 'Use against the usual way',
};

/** Attributes whose values are names, not numbers: the colour is one per value, not a gradient. */
const CATEGORICAL = new Set(['kind', 'project', 'hub', 'problem', 'library']);

const metricLabel = (metric: string): string => METRIC_LABELS[metric] ?? metric;

export function buildLegend(input: LegendInput): Legend {
  return input.dataModel ? dataModelLegend(input) : { nodes: nodesSection(input), links: linksSection(input), layers: layersOf(input) };
}

const REFERENCES: LegendSection = {
  title: 'References',
  swatches: [
    { label: 'Foreign key the database declares (FK)', color: REFERENCE_COLORS.declared, shape: 'line' },
    { label: 'Read from the names of the columns (fk)', color: REFERENCE_COLORS.inferred, shape: 'line' },
  ],
  gradient: null,
  notes: ['From the row of the key (a dot) to the table it refers to (an arrowhead)'],
};

/** A Data Vault: the tables by what they are in it, a cluster per hub and per link with its satellites. */
function dataVaultLegend(): Legend {
  const labels: Record<string, string> = {
    hub: 'Hub (business keys)',
    link: 'Link (between hubs)',
    pit: 'Point-in-time table (a snapshot of satellites)',
    bridge: 'Bridge table (a many-to-many of satellites)',
    satellite: 'Satellite (lighter tone of its hub or link)',
    other: 'Other table',
  };
  const swatches = Object.entries(labels).map(([kind, label]): LegendSwatch => ({ label, color: kind === 'satellite' ? satelliteColor(VAULT_COLORS.hub) : VAULT_COLORS[kind], shape: 'square' }));
  return {
    nodes: { title: 'Colour: part of the Data Vault', swatches, gradient: null, notes: ['Told by the parser from the schemas and the names of the tables'] },
    links: { ...REFERENCES, notes: ['A link between layers takes the colour of the layer it leaves', 'A link from a satellite takes the colour of the hub or link it describes', 'The arrow goes from the table that knows to the one known: right to left across the layers, from a link or a hub to its satellites, and from a point-in-time or a bridge to the satellites it builds on'] },
    layers: ['Each layer box takes a lighter tone of the colour of its arrows, cool to warm along the flow; Reference and Other stand beside it', 'Each hub and each link amid its satellites: a sphere, the cluster', 'The clusters stand apart, each near those it refers to', 'Other tables: alone, in no cluster'],
  };
}

function dataModelLegend({ visual, vault }: LegendInput): Legend {
  if (visual.mesh.color === 'vault' || (vault && visual.mesh.color === null)) return dataVaultLegend();
  return {
    nodes: flowSection('Colour: group of tables in the flow of references', 'group', 'square', 'refers to others', 'referred to by others', [
      'Each group stands in a sphere, named after its most referenced table',
      'Without a reference between groups, each keeps a colour of its own',
    ]),
    links: REFERENCES,
    layers: ['A table stands left of the tables it refers to', 'Tables bound to no other: in rows at the bottom of their sphere'],
  };
}

/**
 * What the colour of a cluster says: its place in the flow of uses, from the sources to the sinks, and whether it is
 * linked to many other clusters both ways, or to one at most.
 */
function flowSection(title: string, noun: string, shape: NodeShape, low: string, high: string, notes: string[]): LegendSection {
  return {
    title,
    swatches: [
      { label: `Central ${noun} (linked both ways to many)`, color: FLOW_COLORS.central, shape },
      { label: `External ${noun} (linked to one other at most)`, color: FLOW_COLORS.external, shape },
    ],
    gradient: { from: FLOW_COLORS.source, through: FLOW_COLORS.through, to: FLOW_COLORS.sink, stops: FLOW_STOPS, low, high },
    notes,
  };
}

function nodesSection({ visual, problems }: LegendInput): LegendSection {
  if (problems) {
    const links = problems.links ? ['Links between clusters: green when they go the way most uses between the two clusters go, red against it, and wider the rarer the uses that go against it; the others take the colour of their own weight'] : [];
    return { title: `Highlight: ${problems.name}`, swatches: [], gradient: { ...PROBLEM_GRADIENT, low: problems.low, high: problems.high }, notes: [problems.description, 'Grey: the highlight says nothing of that node', ...links] };
  }
  const { types, mesh } = visual;
  const notes = mesh.size !== null ? [`Size: ${metricLabel(mesh.size)}`] : [];

  const byCluster = mesh.color === 'group' || mesh.color === 'cluster' || (mesh.color === null && types.colorBy === 'group');
  if (mesh.color !== null && !byCluster) {
    if (CATEGORICAL.has(mesh.color)) return { title: `Colour: ${metricLabel(mesh.color)}`, swatches: [], gradient: null, notes: ['One colour per value', ...notes] };
    const flow = mesh.color === 'stage';
    const [from, through, to] = flow ? FLOW : HEAT;
    return {
      title: `Colour: ${metricLabel(mesh.color)}`,
      swatches: [],
      gradient: { from, through, to, low: flow ? 'source' : 'low', high: flow ? 'sink' : 'high' },
      notes: flow ? ['Links go the way the data does: reads from the data to the operation', ...notes] : notes,
    };
  }
  if (byCluster) {
    return flowSection('Colour: cluster in the flow of uses', 'cluster', 'sphere', 'source (uses others)', 'sink (used by others)', [
      'Tone: kind (data lighter, operations darker)',
      'Without a link between clusters, each keeps a colour of its own',
      ...notes,
    ]);
  }

  return { title: 'Colour and shape: type', swatches: [], gradient: null, notes: ['One colour and one shape per kind (see Show)', ...notes] };
}

function linksSection({ visual, edgeKinds }: LegendInput): LegendSection {
  const { links } = visual;
  const swatches: LegendSwatch[] = [];
  const notes = links.widthByCount ? ['Thickness: number of uses'] : [];

  const typed = [...edgeKinds].filter((kind) => kind !== 'contains' && edgeColor(kind) !== undefined);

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
  if (byLayer.size === 0) return ['Inner layers: the most used, outer ones: the least used'];
  return [...byLayer].sort(([a], [b]) => a - b).map(([layer, labels]) => `Layer ${layer}${layer === 1 ? ' (inner)' : ''}: ${[...labels].join(', ')}`);
}
