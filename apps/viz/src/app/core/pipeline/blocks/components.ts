import type { CodeEdge, CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { type BlockDefinition, type BlockOutput, textParam } from '../block';

/** The kinds of link written as a comma separated list of `type_of`. */
const kinds = (text: string): ReadonlySet<string> => new Set(text.split(',').map((kind) => kind.trim()).filter((kind) => kind.length > 0));

/**
 * Names the connected components of the chosen links `k1`, `k2`... by decreasing size, in the `cluster` attribute of
 * their nodes. Nodes joined by none of those links keep no cluster and stay at the middle. Unlike a community, a
 * component needs no tuning: two cards are in the same one exactly when a chain of links joins them.
 */
export function componentsOf(graph: CodeGraph, links: ReadonlySet<string>, singletons = false): BlockOutput {
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    let at = id;
    while (parent.get(at) !== undefined && parent.get(at) !== root) {
      const next = parent.get(at)!;
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  const union = (edge: CodeEdge): void => {
    if (!links.has(edge.kind) || edge.source === edge.target) return;
    const from = find(edge.source);
    const to = find(edge.target);
    if (from !== to) parent.set(to, from);
  };
  for (const edge of graph.edges) union(edge);

  const members = new Map<string, string[]>();
  for (const node of graph.nodes) {
    const root = find(node.id);
    members.set(root, [...(members.get(root) ?? []), node.id]);
  }
  const ranked = [...members]
    .filter(([, ids]) => singletons || ids.length > 1)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const names = new Map(ranked.map(([root], index) => [root, `k${index + 1}`] as const));

  const nodes: CodeNode[] = graph.nodes.map((node) => {
    const { cluster: _cluster, clusterName: _name, ...rest } = node.attrs ?? {};
    const name = names.get(find(node.id));
    return name === undefined ? { ...node, attrs: rest } : { ...node, attrs: { ...rest, cluster: name, clusterName: name } };
  });
  const sizes = ranked.map(([, ids]) => ids.length);
  return { graph: { ...graph, nodes }, info: `${ranked.length} components, largest ${sizes[0] ?? 0} cards` };
}

const componentsBlock: BlockDefinition = {
  type: 'components',
  label: 'Highlight connected components',
  group: 'cluster',
  description:
    'Groups the cards joined by a chain of the chosen links, and writes each group to the `cluster` attribute: ' +
    'colour, sphere or box by it afterwards. Cards joined by none of those links stay at the middle. ' +
    'A component is exact, with no resolution to tune, unlike a community.',
  defaults: { links: 'type_of', singletons: false },
  fields: [
    { key: 'links', label: 'Links that join the cards (comma separated)', kind: 'text', placeholder: 'type_of' },
    { key: 'singletons', label: 'Give every single card a cluster of its own', kind: 'boolean' },
  ],
  apply: (graph, params) => componentsOf(graph, kinds(textParam(params, 'links', 'type_of')), params['singletons'] === true),
};

export const COMPONENT_BLOCKS: readonly BlockDefinition[] = [componentsBlock];
