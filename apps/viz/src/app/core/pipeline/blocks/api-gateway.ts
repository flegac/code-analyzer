import type { CodeEdge, CodeGraph, CodeNode } from '../../graph/code-graph';
import { type BlockDefinition, type BlockOutput, booleanParam, listParam, numberParam, textParam } from '../block';
import { mergeNodes } from '../graph-ops';
import { cardAttrs } from './cards';
import { clusterOf, clusterTitles } from './cluster-titles';
import { type Crossing, byRole, legs } from './gateway-legs';
import { type ZoneMode, zonesOf } from './gateway-zones';

const MEMBER_KINDS = ['field', 'variable', 'constant', 'function', 'method'];
const USE_KINDS = ['calls', 'reads', 'writes', 'type_of', 'extends', 'implements'];
const DEFAULT_USES = ['calls', 'reads', 'writes', 'type_of'];
const DATA_KINDS = new Set(['field', 'variable', 'constant']);

export interface GatewayOptions {
  memberKinds: ReadonlySet<string>;
  useKinds: ReadonlySet<string>;
  mode: ZoneMode;
  resolution: number;
  groups: readonly string[];
  /** Keeps a gateway only where it leaves fewer links than there were. */
  onlyWhenSimpler: boolean;
  /** The members used from outside become rows of the gateway card, which then is the API itself, instead of staying beside it. */
  absorb: boolean;
  /** Drops the links that neither go to a gateway nor leave one, so that the view shows two kinds of links only. */
  onlyGatewayLinks: boolean;
}

export interface GatewayResult {
  graph: CodeGraph;
  gateways: number;
  before: number;
  after: number;
}

/**
 * Puts a gateway in front of every zone (a cluster, or several clusters that use each other): the uses that enter the zone
 * from outside go to the gateway, which uses the member in turn. Directions, kinds and counts stay on both legs, so every
 * use is still a path from its user to its member, and the many-to-many links of a zone become one per user and one per
 * member. The card of a gateway lists the contract, the members used from outside, the most used first.
 */
export function materializeGateways(graph: CodeGraph, options: GatewayOptions): GatewayResult {
  const zones = zonesOf(graph, { mode: options.mode, resolution: options.resolution, groups: options.groups, useKinds: options.useKinds });
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const zoneOfNode = (id: string): string | undefined => {
    const cluster = clusterOf(nodes.get(id) as CodeNode);
    return cluster === null ? undefined : zones.get(cluster);
  };

  const byZone = new Map<string, Crossing[]>();
  for (const edge of graph.edges) {
    const member = nodes.get(edge.target);
    if (!options.useKinds.has(edge.kind) || !member || !options.memberKinds.has(member.kind) || member.origin === 'external') continue;
    const zone = zoneOfNode(edge.target);
    if (zone === undefined || zone === zoneOfNode(edge.source)) continue;
    byZone.set(zone, [...(byZone.get(zone) ?? []), { edge, zone }]);
  }

  const titleOf = clusterTitles(graph);
  const gateway = (zone: string): string => `gateway.${zone}`;
  const rerouted = new Set<CodeEdge>();
  const added = new Map<string, CodeEdge>();
  const created: CodeNode[] = [];
  const absorbed = new Map<string, string>();
  const cards = new Map<string, () => CodeNode>();
  let before = 0;
  let after = 0;

  for (const [zone, crossings] of byZone) {
    const { users, members } = legs(crossings, gateway);
    const links = options.absorb ? users.size : users.size + members.size;
    if (options.onlyWhenSimpler && links >= crossings.length) continue;
    before += crossings.length;
    after += links;
    const card = () => gatewayNode(zone, gateway(zone), crossings, nodes, zones, titleOf, users.size, new Set(crossings.map(({ edge }) => edge.target)).size);
    if (options.absorb) {
      for (const { edge } of crossings) absorbed.set(edge.target, gateway(zone));
      cards.set(gateway(zone), card);
      continue;
    }
    for (const { edge } of crossings) rerouted.add(edge);
    for (const [id, link] of [...users, ...members]) added.set(id, link);
    created.push(card());
  }
  if (cards.size + created.length === 0) return { graph, gateways: 0, before: 0, after: 0 };

  const keepOthers = !options.onlyGatewayLinks;
  if (options.absorb) {
    const merged = mergeNodes(graph, (node) => absorbed.get(node.id) ?? node.id, (id) => (cards.get(id) as () => CodeNode)());
    return { graph: { ...merged, edges: byRole(merged.edges, new Set(cards.keys()), keepOthers) }, gateways: cards.size, before, after };
  }
  const edges = [...graph.edges.filter((edge) => !rerouted.has(edge)), ...added.values()];
  return { graph: { ...graph, nodes: [...graph.nodes, ...created], edges: byRole(edges, new Set(created.map((node) => node.id)), keepOthers) }, gateways: created.length, before, after };
}

function gatewayNode(
  zone: string,
  id: string,
  crossings: readonly Crossing[],
  nodes: ReadonlyMap<string, CodeNode>,
  zones: ReadonlyMap<string, string>,
  titleOf: (cluster: string) => string,
  consumers: number,
  entries: number,
): CodeNode {
  const uses = new Map<string, number>();
  const hosts = new Map<string, number>();
  for (const { edge } of crossings) {
    uses.set(edge.target, (uses.get(edge.target) ?? 0) + (edge.count ?? 1));
    const host = clusterOf(nodes.get(edge.target) as CodeNode) as string;
    hosts.set(host, (hosts.get(host) ?? 0) + (edge.count ?? 1));
  }
  const clusters = [...zones].filter(([, other]) => other === zone).map(([cluster]) => cluster);
  const main = [...hosts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const title = clusters.length === 1 ? titleOf(main) : `${titleOf(main)} +${clusters.length - 1}`;
  // listed most used first, on copies: the real members keep their attributes
  const listed = [...uses].map(([member, count]): CodeNode => ({ ...(nodes.get(member) as CodeNode), attrs: { ...nodes.get(member)?.attrs, uses: count } }));
  const project = nodes.get([...uses.keys()][0])?.attrs?.['project'];
  return {
    id,
    kind: 'interface',
    name: `${title} gateway`,
    parent: null,
    origin: 'internal',
    attrs: {
      cluster: main,
      ...(project === undefined ? {} : { project }),
      ...cardAttrs(title, 'gateway', listed.filter((node) => DATA_KINDS.has(node.kind)), listed.filter((node) => !DATA_KINDS.has(node.kind)), 'used'),
      consumers,
      entries,
      zone: clusters.length,
    },
  };
}

const apiGateway: BlockDefinition = {
  type: 'api-gateway',
  label: 'API gateways',
  group: 'transform',
  description:
    'Puts a gateway in front of every zone, a cluster or several clusters that use each other. The members used from outside are the ' +
    'API: the gateway card lists them, the most used first, and every use from outside ends on the card. The links are of two kinds only: ' +
    '"uses" (to a gateway) and "backs" (from a gateway to what implements it), whatever they were before, added up per pair. Without "API as rows", the members stay beside the card and ' +
    'a use becomes a path user, gateway, member. Run it after the communities and before the data classes.',
  defaults: { zones: 'cluster', resolution: 1, groups: [], kinds: MEMBER_KINDS, uses: DEFAULT_USES, onlyWhenSimpler: true, absorb: true, onlyGatewayLinks: true },
  fields: [
    {
      key: 'zones',
      label: 'A gateway for',
      kind: 'select',
      options: [
        { value: 'cluster', label: 'each cluster' },
        { value: 'coupled', label: 'each group of clusters that use each other' },
      ],
    },
    { key: 'resolution', label: 'Resolution of the groups of clusters', kind: 'number', min: 0.1, max: 5, step: 0.1 },
    { key: 'groups', label: 'Clusters sharing a gateway (one zone per line)', kind: 'patterns', placeholder: 'c1 c2' },
    { key: 'kinds', label: 'Members behind a gateway', kind: 'multi', options: MEMBER_KINDS.map((value) => ({ value, label: value })) },
    { key: 'uses', label: 'Links that make a use', kind: 'multi', options: USE_KINDS.map((value) => ({ value, label: value })) },
    { key: 'onlyWhenSimpler', label: 'Only where it saves links', kind: 'boolean' },
    { key: 'absorb', label: 'API as rows of the card (else the members stay beside it)', kind: 'boolean' },
    { key: 'onlyGatewayLinks', label: 'Only the links to and from the gateways', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const result = materializeGateways(graph, {
      memberKinds: new Set(listParam(params, 'kinds')),
      useKinds: new Set(listParam(params, 'uses')),
      mode: textParam(params, 'zones', 'cluster') === 'coupled' ? 'coupled' : 'cluster',
      resolution: numberParam(params, 'resolution', 1),
      groups: listParam(params, 'groups'),
      onlyWhenSimpler: booleanParam(params, 'onlyWhenSimpler', true),
      absorb: booleanParam(params, 'absorb', true),
      onlyGatewayLinks: booleanParam(params, 'onlyGatewayLinks', true),
    });
    return {
      graph: result.graph,
      info: result.gateways === 0 ? 'no gateway saves links (run the communities first)' : `${result.gateways} gateways · ${result.before} → ${result.after} links`,
    };
  },
};

export const API_GATEWAY_BLOCKS: readonly BlockDefinition[] = [apiGateway];
