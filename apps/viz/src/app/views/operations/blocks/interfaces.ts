import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, booleanParam, listParam, numberParam } from '../block';
import { mergeNodes } from '../graph-ops';
import { cardAttrs } from './cards';
import { segregate } from './client-sets';
import { clusterOf, clusterTitles } from './cluster-titles';
import { byRole } from './role-links';

const MEMBER_KINDS = ['field', 'variable', 'constant', 'function', 'method'];
const USE_KINDS = ['calls', 'reads', 'writes', 'type_of', 'extends', 'implements'];
const DEFAULT_USES = ['calls', 'reads', 'writes', 'type_of'];
const DATA_KINDS = new Set(['field', 'variable', 'constant']);
const OUTSIDE = '';
const SHOWN_CLIENTS = 2;

export interface InterfaceOptions {
  memberKinds: ReadonlySet<string>;
  useKinds: ReadonlySet<string>;
  /** An interface of fewer members joins the one of its cluster whose clients are the closest. */
  minMembers: number;
  /** Drops the links that neither go to an interface nor leave one. */
  onlyInterfaceLinks: boolean;
}

export interface InterfaceResult {
  graph: CodeGraph;
  interfaces: number;
  clusters: number;
}

/**
 * Proposes the interfaces each cluster should expose to the others: its members used from other clusters, split by the
 * clients that use them, so that every client cluster depends on what it uses only. Each interface becomes a card whose
 * rows are its members, the most used first; the uses from outside end on it (`uses`) and what its members rely on
 * leaves it (`backs`).
 */
export function proposeInterfaces(graph: CodeGraph, options: InterfaceOptions): InterfaceResult {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const clientOf = (id: string): string => clusterOf(nodes.get(id) as CodeNode) ?? OUTSIDE;

  const clientsOf = new Map<string, Map<string, Set<string>>>();
  const usesOf = new Map<string, number>();
  for (const edge of graph.edges) {
    const member = nodes.get(edge.target);
    if (!options.useKinds.has(edge.kind) || !member || !options.memberKinds.has(member.kind) || member.origin === 'external') continue;
    const provider = clusterOf(member);
    const client = clientOf(edge.source);
    if (provider === null || client === provider) continue;
    const members = clientsOf.get(provider) ?? clientsOf.set(provider, new Map()).get(provider)!;
    (members.get(edge.target) ?? members.set(edge.target, new Set()).get(edge.target)!).add(client);
    usesOf.set(edge.target, (usesOf.get(edge.target) ?? 0) + (edge.count ?? 1));
  }
  if (clientsOf.size === 0) return { graph, interfaces: 0, clusters: 0 };

  const titleOf = clusterTitles(graph);
  const nameOf = (client: string): string => (client === OUTSIDE ? 'outside' : titleOf(client));
  const usesIn = (members: readonly string[]): number => members.reduce((sum, member) => sum + (usesOf.get(member) ?? 0), 0);
  const cards = new Map<string, () => CodeNode>();
  const absorbed = new Map<string, string>();

  for (const [provider, members] of [...clientsOf].sort(([a], [b]) => a.localeCompare(b))) {
    const sets = segregate(members, options.minMembers).sort((a, b) => usesIn(b.members) - usesIn(a.members));
    sets.forEach(({ clients, members: held }, index) => {
      const id = `interface.${provider}.${index}`;
      for (const member of held) absorbed.set(member, id);
      const listed = held
        .map((member): CodeNode => ({ ...(nodes.get(member) as CodeNode), attrs: { ...nodes.get(member)?.attrs, uses: usesOf.get(member) ?? 0 } }))
        .sort((a, b) => Number(b.attrs?.['uses']) - Number(a.attrs?.['uses']));
      cards.set(id, () => interfaceNode(id, provider, titleOf(provider), [...clients].map(nameOf).sort(), listed));
    });
  }

  const merged = mergeNodes(graph, (node) => absorbed.get(node.id) ?? node.id, (id) => (cards.get(id) as () => CodeNode)());
  return {
    graph: { ...merged, edges: byRole(merged.edges, new Set(cards.keys()), !options.onlyInterfaceLinks) },
    interfaces: cards.size,
    clusters: clientsOf.size,
  };
}

function interfaceNode(id: string, provider: string, providerTitle: string, clients: readonly string[], listed: readonly CodeNode[]): CodeNode {
  const shown = clients.slice(0, SHOWN_CLIENTS).join(', ') + (clients.length > SHOWN_CLIENTS ? ` +${clients.length - SHOWN_CLIENTS}` : '');
  const title = `${providerTitle} for ${shown}`;
  const project = listed[0]?.attrs?.['project'];
  return {
    id,
    kind: 'interface',
    name: title,
    parent: null,
    origin: 'internal',
    attrs: {
      cluster: provider,
      ...(project === undefined ? {} : { project }),
      ...cardAttrs(title, 'interface', listed.filter((node) => DATA_KINDS.has(node.kind)), listed.filter((node) => !DATA_KINDS.has(node.kind)), 'used'),
      clients: clients.join(', '),
      entries: listed.length,
    },
  };
}

const interfaces: BlockDefinition = {
  type: 'interfaces',
  label: 'Interfaces',
  group: 'transform',
  description:
    'Proposes the interfaces between the clusters: the members of a cluster used from other clusters, split by the set of ' +
    'clusters that use them, so that no client depends on what it does not use. Each interface is a card listing its members, ' +
    'the most used first; the links are "uses" (into an interface) and "backs" (out of it, to what its members rely on). ' +
    'Run it after the communities and before the data classes.',
  defaults: { kinds: MEMBER_KINDS, uses: DEFAULT_USES, minMembers: 2, onlyInterfaceLinks: true },
  fields: [
    { key: 'kinds', label: 'Members an interface can hold', kind: 'multi', options: MEMBER_KINDS.map((value) => ({ value, label: value })) },
    { key: 'uses', label: 'Links that make a use', kind: 'multi', options: USE_KINDS.map((value) => ({ value, label: value })) },
    { key: 'minMembers', label: 'Fewest members of an interface (smaller ones join the closest)', kind: 'number', min: 1, max: 20, step: 1 },
    { key: 'onlyInterfaceLinks', label: 'Only the links to and from the interfaces', kind: 'boolean' },
  ],
  apply: (graph, params): BlockOutput => {
    const result = proposeInterfaces(graph, {
      memberKinds: new Set(listParam(params, 'kinds')),
      useKinds: new Set(listParam(params, 'uses')),
      minMembers: numberParam(params, 'minMembers', 2),
      onlyInterfaceLinks: booleanParam(params, 'onlyInterfaceLinks', true),
    });
    return {
      graph: result.graph,
      info: result.interfaces === 0 ? 'no cluster is used from outside (run the communities first)' : `${result.interfaces} interfaces for ${result.clusters} clusters`,
    };
  },
};

export const INTERFACE_BLOCKS: readonly BlockDefinition[] = [interfaces];
