import chroma from 'chroma-js';

/** A node as the flow of uses sees it: its id, and the cluster it belongs to. */
export interface FlowNode {
  id: string;
  group: unknown;
}

/** A link between two nodes, weighed by how many uses it stands for. */
export interface FlowLink {
  source: string;
  target: string;
  weight?: number;
}

/**
 * The colours of the clusters: blue where the uses start, through cyan and teal, to amber where they end, with the very
 * connected clusters and the ones out of the flow in colours of their own.
 */
export const FLOW_COLORS = {
  source: '#2563eb',
  through: '#00c2a8',
  sink: '#f59e0b',
  central: '#c026d3',
  external: '#8a94a6',
} as const;

/** The gradient the flow is read on, vivid at every step so that neighbouring places in the flow stand apart. */
export const FLOW_STOPS = [FLOW_COLORS.source, '#0ea5e9', FLOW_COLORS.through, '#a3c400', FLOW_COLORS.sink] as const;

/** The colours of clusters that no use links to another: the flow colours first, in the order the clusters are met. */
const DISTINCT_COLORS = [FLOW_COLORS.source, '#0f9d8f', FLOW_COLORS.sink, '#7c3aed', '#0891b2', '#84cc16', '#db2777', '#64748b'] as const;

/** The most links to other clusters a cluster may have and still count as external. */
const EXTERNAL_DEGREE = 1;
/** A central cluster is linked to at least this many others, both ways. */
const CENTRAL_DEGREE = 4;
/** The share of the best-connected clusters that count as central. */
const CENTRAL_SHARE = 0.9;

interface Flow {
  /** Weight of the links coming from other clusters. */
  in: number;
  /** Weight of the links going to other clusters. */
  out: number;
  /** The other clusters it is linked to, whichever way. */
  neighbours: Set<unknown>;
}

/**
 * One colour per cluster, read from the flow of uses between them: a cluster that uses others takes a shade nearer
 * the sources, one that is used nearer the sinks, the two ends of a blue-to-amber gradient. A cluster linked both
 * ways to many others is central; one linked to at most one other, or to none, is external. Without any link between
 * two clusters the flow says nothing, and each takes a colour of its own instead.
 */
export function groupFlowColors(nodes: readonly FlowNode[], links: readonly FlowLink[] = []): Map<unknown, string> {
  const groups: unknown[] = [];
  const seen = new Set<unknown>();
  const groupOf = new Map<string, unknown>();
  for (const node of nodes) {
    if (node.group === null || node.group === undefined) continue;
    groupOf.set(node.id, node.group);
    if (seen.has(node.group)) continue;
    seen.add(node.group);
    groups.push(node.group);
  }
  if (groups.length === 0) return new Map();

  const flows = new Map<unknown, Flow>();
  const flow = (group: unknown): Flow => {
    let found = flows.get(group);
    if (!found) flows.set(group, (found = { in: 0, out: 0, neighbours: new Set() }));
    return found;
  };
  let wired = 0;
  for (const link of links) {
    const [source, target] = [groupOf.get(link.source), groupOf.get(link.target)];
    if (source === undefined || target === undefined || source === target) continue;
    const weight = link.weight ?? 1;
    const [from, to] = [flow(source), flow(target)];
    from.out += weight;
    to.in += weight;
    from.neighbours.add(target);
    to.neighbours.add(source);
    wired += 1;
  }

  // no use leaves a cluster for another: the flow tells nothing, so each cluster keeps a colour of its own
  if (wired === 0) return distinctColors(groups);

  const degree = (group: unknown): number => flows.get(group)?.neighbours.size ?? 0;
  const linked = groups.map(degree).filter((value) => value >= 2).sort((a, b) => a - b);
  const at = Math.floor((linked.length - 1) * CENTRAL_SHARE);
  const central = Math.max(CENTRAL_DEGREE, linked.length === 0 ? 0 : linked[at]);
  const scale = chroma.scale([...FLOW_STOPS]).mode('oklch');

  const colors = new Map<unknown, string>();
  for (const group of groups) {
    const current = flows.get(group) ?? { in: 0, out: 0, neighbours: new Set<unknown>() };
    if (current.neighbours.size <= EXTERNAL_DEGREE) {
      colors.set(group, FLOW_COLORS.external);
      continue;
    }
    if (current.neighbours.size >= central && current.in > 0 && current.out > 0) {
      colors.set(group, FLOW_COLORS.central);
      continue;
    }
    const total = current.in + current.out;
    // 0 at the sources (the uses leave them), 1 at the sinks (the uses reach them)
    colors.set(group, scale(total === 0 ? 0.5 : (1 - (current.out - current.in) / total) / 2).hex());
  }
  return colors;
}

/** A colour per group, in the order the groups are first met: the flow colours first, so that a cluster never comes out orange by accident. */
function distinctColors(groups: readonly unknown[]): Map<unknown, string> {
  const palette: readonly string[] =
    groups.length <= DISTINCT_COLORS.length ? DISTINCT_COLORS.slice(0, groups.length) : chroma.scale([...DISTINCT_COLORS]).mode('oklch').colors(groups.length);
  return new Map(groups.map((group, index) => [group, palette[index] ?? FLOW_COLORS.external]));
}
