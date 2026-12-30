import type { CodeGraph } from '../../graph/model/code-graph';
import { COMPONENT_BLOCKS } from './blocks/components';
import { CLUSTER_BLOCKS } from './blocks/clustering';
import { FILTER_BLOCKS } from './blocks/filters';
import { INTERFACE_BLOCKS } from './blocks/interfaces';
import { DETAIL_BLOCKS } from './blocks/detail';
import { DEFAULT_DETAIL, DENSE_LINKS, DENSE_LINKS_PER_NODE } from './detail';
import { LINE_CARD_BLOCKS } from './blocks/line-cards';
import { NAME_CARD_BLOCKS } from './blocks/name-cards';
import { SETTLE_BLOCKS } from './blocks/settle';
import { OBJECT_BLOCKS } from './blocks/objects';
import { DATA_CLASS_BLOCKS } from './blocks/data-classes';
import { PACKAGE_BLOCKS } from './blocks/packages';
import { QUERY_CARD_BLOCKS } from './blocks/query-cards';
import { STRUCTURE_USAGE_BLOCKS } from './blocks/structure-usage';
import { TYPE_CARD_BLOCKS } from './blocks/type-cards';
import { DATA_FLOW_BLOCKS } from './blocks/dataflow';
import { USAGE_BLOCKS } from './blocks/usage';
import { UTILITY_BLOCKS } from './blocks/utilities';
import { TABLE_CARD_BLOCKS } from './datamodel/table-cards';
import { TABLE_GROUP_BLOCKS } from './datamodel/table-groups';
import { DATA_VAULT_BLOCKS } from './datamodel/data-vault';
import { type Block, type BlockDefinition, type BlockStage, type Params, stageOfGroup } from './block';

export const BLOCK_DEFINITIONS: readonly BlockDefinition[] = [...FILTER_BLOCKS, ...OBJECT_BLOCKS, ...PACKAGE_BLOCKS, ...DETAIL_BLOCKS, ...USAGE_BLOCKS, ...DATA_FLOW_BLOCKS, ...DATA_CLASS_BLOCKS, ...TYPE_CARD_BLOCKS, ...LINE_CARD_BLOCKS, ...QUERY_CARD_BLOCKS, ...NAME_CARD_BLOCKS, ...CLUSTER_BLOCKS, ...COMPONENT_BLOCKS, ...UTILITY_BLOCKS, ...SETTLE_BLOCKS, ...INTERFACE_BLOCKS, ...STRUCTURE_USAGE_BLOCKS, ...TABLE_CARD_BLOCKS, ...TABLE_GROUP_BLOCKS, ...DATA_VAULT_BLOCKS];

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
