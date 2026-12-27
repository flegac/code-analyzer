import { EDGE_KINDS, NODE_KINDS, ROLE_EDGE_KINDS, type CodeNode } from '../../../graph/model/code-graph';
import { CLUSTER_CARD_KINDS } from '../../../graph/model/data-class';
import { GraphFilter } from '../../../graph/operations/graph-filter';
import {
  type BlockDefinition,
  booleanParam,
  groupsParam,
  listParam,
  numberParam,
  textParam,
} from '../block';
import { adjacencyOf, keepEdges, keepNodes, mergeNodes } from '../graph-ops';

const options = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

const nodeKinds: BlockDefinition = {
  type: 'node-kinds',
  label: 'Node kinds',
  group: 'relations',
  description: 'Keeps the nodes of the chosen kinds (data: field, variable, constant; transformations: function, method).',
  defaults: { kinds: [...NODE_KINDS] },
  fields: [{ key: 'kinds', label: 'Kinds', kind: 'multi', options: options(NODE_KINDS) }],
  apply: (graph, params) => {
    const kinds = new Set(listParam(params, 'kinds'));
    // the data classes and the proposed interfaces are made on purpose by their own block: this filter leaves them alone
    return keepNodes(graph, (node) => kinds.has(node.kind) || CLUSTER_CARD_KINDS.has(node.kind) || node.attrs?.['stereotype'] === 'interface');
  },
};

const edgeKinds: BlockDefinition = {
  type: 'edge-kinds',
  label: 'Edge kinds',
  group: 'relations',
  description: 'Keeps the links of the chosen kinds; names matched heuristically can be left out. The links a view makes (API uses, structure uses) stay.',
  defaults: { kinds: EDGE_KINDS.filter((kind) => kind !== 'contains'), exactOnly: false },
  fields: [
    { key: 'kinds', label: 'Kinds', kind: 'multi', options: options(EDGE_KINDS.filter((kind) => kind !== 'contains')) },
    { key: 'exactOnly', label: 'Exact links only', kind: 'boolean' },
  ],
  apply: (graph, params) => {
    const kinds = new Set(listParam(params, 'kinds'));
    const exactOnly = booleanParam(params, 'exactOnly');
    return keepEdges(
      graph,
      (edge) => edge.kind === 'contains' || ROLE_EDGE_KINDS.has(edge.kind) || (kinds.has(edge.kind) && !(exactOnly && edge.confidence === 'heuristic')),
    );
  },
};

const selectNodes: BlockDefinition = {
  type: 'select-nodes',
  label: 'Select by name',
  group: 'filter',
  description: 'Keeps nodes matching one of the patterns (empty: all) and drops those matching an exclusion. ' +
    'A pattern is an id, a prefix (a.b.*), a suffix (*.b) or a group (@name).',
  defaults: { selected: [], excluded: [], groups: {} },
  fields: [
    { key: 'selected', label: 'Keep (one per line)', kind: 'patterns', placeholder: 'my.pkg.*' },
    { key: 'excluded', label: 'Drop (one per line)', kind: 'patterns', placeholder: '*.tests.*' },
  ],
  apply: (graph, params) => {
    const filter = new GraphFilter({
      selected: listParam(params, 'selected'),
      excluded: listParam(params, 'excluded'),
      groups: groupsParam(params, 'groups'),
    });
    return keepNodes(graph, (node) => filter.accept(node.id));
  },
};

const nodesById: BlockDefinition = {
  type: 'nodes-by-id',
  label: 'Chosen nodes',
  group: 'filter',
  description: 'Keeps only the nodes listed by their exact id, or drops them. Made by the table of nodes.',
  defaults: { mode: 'keep', ids: [] },
  fields: [
    {
      key: 'mode',
      label: 'The listed nodes are',
      kind: 'select',
      options: [
        { value: 'keep', label: 'the only ones kept' },
        { value: 'drop', label: 'dropped' },
      ],
    },
    { key: 'ids', label: 'Ids (one per line)', kind: 'patterns' },
  ],
  apply: (graph, params) => {
    const ids = new Set(listParam(params, 'ids'));
    const keep = textParam(params, 'mode', 'keep') === 'keep';
    return keepNodes(graph, (node) => ids.has(node.id) === keep);
  },
};

const minDegree: BlockDefinition = {
  type: 'min-degree',
  label: 'Minimum degree',
  group: 'filter',
  description: 'Drops the nodes linked to fewer than N others (1 removes the isolated ones).',
  defaults: { minDegree: 1 },
  fields: [{ key: 'minDegree', label: 'At least', kind: 'number', min: 0, max: 50, step: 1 }],
  apply: (graph, params) => {
    const minimum = numberParam(params, 'minDegree', 1);
    const neighbours = adjacencyOf(graph, 'both');
    return keepNodes(graph, (node) => (neighbours.get(node.id)?.size ?? 0) >= minimum);
  },
};

const minEdgeCount: BlockDefinition = {
  type: 'min-edge-count',
  label: 'Minimum link weight',
  group: 'filter',
  description: 'Drops the links standing for fewer than N occurrences in the code.',
  defaults: { minCount: 2 },
  fields: [{ key: 'minCount', label: 'At least', kind: 'number', min: 1, max: 100, step: 1 }],
  apply: (graph, params) => {
    const minimum = numberParam(params, 'minCount', 1);
    return keepEdges(graph, (edge) => edge.kind === 'contains' || (edge.count ?? 1) >= minimum);
  },
};

const neighborhood: BlockDefinition = {
  type: 'neighborhood',
  label: 'Neighbourhood',
  group: 'filter',
  description: 'Keeps a node and what is within N links of it.',
  defaults: { focus: '', depth: 2, direction: 'both' },
  fields: [
    { key: 'focus', label: 'Node id', kind: 'text', placeholder: 'pkg.mod::Class/field' },
    { key: 'depth', label: 'Links away', kind: 'number', min: 1, max: 10, step: 1 },
    {
      key: 'direction',
      label: 'Direction',
      kind: 'select',
      options: [
        { value: 'both', label: 'both ways' },
        { value: 'out', label: 'outgoing (what it uses)' },
        { value: 'in', label: 'incoming (who uses it)' },
      ],
    },
  ],
  apply: (graph, params) => {
    const focus = textParam(params, 'focus').trim();
    if (!focus) return graph;
    if (!graph.nodes.some((node) => node.id === focus)) throw new Error(`No node "${focus}"`);

    const direction = textParam(params, 'direction', 'both') as 'both' | 'out' | 'in';
    const neighbours = adjacencyOf(graph, direction);
    const reached = new Set([focus]);
    let frontier = [focus];
    for (let step = 0; step < numberParam(params, 'depth', 2) && frontier.length > 0; step++) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const other of neighbours.get(id) ?? []) {
          if (!reached.has(other)) {
            reached.add(other);
            next.push(other);
          }
        }
      }
      frontier = next;
    }
    return keepNodes(graph, (node) => reached.has(node.id));
  },
};

/** Id of `id` cut after `depth` dotted segments: `a.b.c.d` -> `a.b` for 2. */
export const prefixOf = (id: string, depth: number): string => id.split('.').slice(0, depth).join('.');

const collapseDepth: BlockDefinition = {
  type: 'collapse-depth',
  label: 'Collapse by depth',
  group: 'filter',
  description: 'Merges everything below N dotted levels of the id into its ancestor.',
  defaults: { depth: 4 },
  fields: [{ key: 'depth', label: 'Levels kept', kind: 'number', min: 1, max: 12, step: 1 }],
  apply: (graph, params) => {
    const depth = Math.max(1, numberParam(params, 'depth', 4));
    return mergeNodes(
      graph,
      (node) => prefixOf(node.id, depth),
      (id): CodeNode => ({ id, kind: 'module', name: id.split('.').pop() ?? id, parent: null }),
    );
  },
};

export const FILTER_BLOCKS: readonly BlockDefinition[] = [
  nodeKinds,
  edgeKinds,
  selectNodes,
  nodesById,
  minDegree,
  minEdgeCount,
  neighborhood,
  collapseDepth,
];
