import type { CodeGraph } from '../graph/code-graph';
import { CLUSTER_BLOCKS } from './blocks/clustering';
import { TRANSFORM_BLOCKS } from './blocks/dop';
import { FILTER_BLOCKS } from './blocks/filters';
import { CLUSTER_API_BLOCKS } from './blocks/cluster-api';
import { FIELD_AFFINITY_BLOCKS } from './blocks/field-affinity';
import { DETAIL_BLOCKS } from './blocks/detail';
import { DEFAULT_DETAIL, DENSE_LINKS, DENSE_LINKS_PER_NODE } from './detail';
import { DATA_CLASS_BLOCKS } from './blocks/data-classes';
import { PACKAGE_BLOCKS } from './blocks/packages';
import { QUERY_CARD_BLOCKS } from './blocks/query-cards';
import { STRUCTURE_BLOCKS } from './blocks/structure';
import { TYPE_CARD_BLOCKS } from './blocks/type-cards';
import { DATA_FLOW_BLOCKS } from './blocks/dataflow';
import { USAGE_BLOCKS } from './blocks/usage';
import { type Block, type BlockDefinition, type BlockGroup, type BlockStage, type Params, stageOfGroup } from './block';

export const BLOCK_DEFINITIONS: readonly BlockDefinition[] = [...FILTER_BLOCKS, ...PACKAGE_BLOCKS, ...DETAIL_BLOCKS, ...USAGE_BLOCKS, ...DATA_FLOW_BLOCKS, ...DATA_CLASS_BLOCKS, ...TYPE_CARD_BLOCKS, ...QUERY_CARD_BLOCKS, ...CLUSTER_BLOCKS, ...STRUCTURE_BLOCKS, ...TRANSFORM_BLOCKS, ...FIELD_AFFINITY_BLOCKS, ...CLUSTER_API_BLOCKS];

export const GROUP_LABELS: Readonly<Record<BlockGroup, string>> = {
  relations: 'Relations',
  filter: 'Filters',
  cluster: 'Clustering',
  transform: 'Transformations',
};

const definitions = new Map(BLOCK_DEFINITIONS.map((definition) => [definition.type, definition] as const));

export const definitionOf = (type: string): BlockDefinition | undefined => definitions.get(type);

/** The workflow stage a block of this type belongs to; unknown types count as relations. */
export const stageOfBlock = (type: string): BlockStage => {
  const definition = definitionOf(type);
  return definition ? stageOfGroup(definition.group) : 'relations';
};

let counter = 0;

/** A new block with the default parameters of its type, optionally overridden. */
export function createBlock(type: string, params: Params = {}): Block {
  const definition = definitionOf(type);
  if (!definition) throw new Error(`Unknown block type "${type}"`);
  counter += 1;
  return { id: `${type}-${counter}-${Math.random().toString(36).slice(2, 6)}`, type, enabled: true, params: { ...definition.defaults, ...params } };
}

/** Block types by group, in display order; only those of one stage when given. */
export function groupedDefinitions(stage?: BlockStage): { group: BlockGroup; label: string; definitions: BlockDefinition[] }[] {
  return (Object.keys(GROUP_LABELS) as BlockGroup[])
    .filter((group) => stage === undefined || stageOfGroup(group) === stage)
    .map((group) => ({
      group,
      label: GROUP_LABELS[group],
      definitions: BLOCK_DEFINITIONS.filter((definition) => definition.group === group),
    }));
}

/**
 * The pipeline a freshly opened graph starts with: the filter rules of the project, the kinds of
 * its first view, and the level of detail that keeps a big graph workable.
 */
export function seedBlocks(graph: CodeGraph, rules: { selected?: string[]; excluded?: string[]; groups?: Record<string, string[]> } = {}): Block[] {
  const blocks: Block[] = [];
  if (rules.selected?.length || rules.excluded?.length) {
    blocks.push(
      createBlock('select-nodes', { selected: rules.selected ?? [], excluded: rules.excluded ?? [], groups: rules.groups ?? {} }),
    );
  }
  blocks.push(...viewBlocks(graph.views?.[0]));
  blocks.push(createBlock('auto-detail', { budget: DEFAULT_DETAIL }));
  if (graph.edges.length > DENSE_LINKS) blocks.push(createBlock('strongest-links', { perNode: DENSE_LINKS_PER_NODE }));
  return blocks;
}

/** The two filters reproducing a view of the graph (none for graphs without views). */
export function viewBlocks(view: { nodeKinds?: string[]; edgeKinds?: string[] } | undefined): Block[] {
  if (!view) return [];
  const blocks: Block[] = [];
  if (view.nodeKinds?.length) blocks.push(createBlock('node-kinds', { kinds: view.nodeKinds }));
  if (view.edgeKinds) blocks.push(createBlock('edge-kinds', { kinds: view.edgeKinds }));
  return blocks;
}
