import type { CodeGraph } from '../graph/code-graph';
import { CLUSTER_BLOCKS } from './blocks/clustering';
import { TRANSFORM_BLOCKS } from './blocks/dop';
import { FILTER_BLOCKS } from './blocks/filters';
import type { Block, BlockDefinition, BlockGroup, Params } from './block';

export const BLOCK_DEFINITIONS: readonly BlockDefinition[] = [...FILTER_BLOCKS, ...CLUSTER_BLOCKS, ...TRANSFORM_BLOCKS];

export const GROUP_LABELS: Readonly<Record<BlockGroup, string>> = {
  filter: 'Filters',
  cluster: 'Clustering',
  transform: 'Transformations',
};

const definitions = new Map(BLOCK_DEFINITIONS.map((definition) => [definition.type, definition] as const));

export const definitionOf = (type: string): BlockDefinition | undefined => definitions.get(type);

let counter = 0;

/** A new block with the default parameters of its type, optionally overridden. */
export function createBlock(type: string, params: Params = {}): Block {
  const definition = definitionOf(type);
  if (!definition) throw new Error(`Unknown block type "${type}"`);
  counter += 1;
  return { id: `${type}-${counter}-${Math.random().toString(36).slice(2, 6)}`, type, enabled: true, params: { ...definition.defaults, ...params } };
}

/** Block types by group, in display order. */
export function groupedDefinitions(): { group: BlockGroup; label: string; definitions: BlockDefinition[] }[] {
  return (Object.keys(GROUP_LABELS) as BlockGroup[]).map((group) => ({
    group,
    label: GROUP_LABELS[group],
    definitions: BLOCK_DEFINITIONS.filter((definition) => definition.group === group),
  }));
}

/**
 * The pipeline a freshly opened graph starts with: the filter rules of the project, the kinds of
 * its first view, and the depth collapse the viewer always applied.
 */
export function seedBlocks(graph: CodeGraph, rules: { selected?: string[]; excluded?: string[]; groups?: Record<string, string[]> } = {}): Block[] {
  const blocks: Block[] = [];
  if (rules.selected?.length || rules.excluded?.length) {
    blocks.push(
      createBlock('select-nodes', { selected: rules.selected ?? [], excluded: rules.excluded ?? [], groups: rules.groups ?? {} }),
    );
  }
  blocks.push(...viewBlocks(graph.views?.[0]));
  blocks.push(createBlock('collapse-depth', { depth: 4 }));
  return blocks;
}

/** The two filters reproducing a view of the graph (none for graphs without views). */
export function viewBlocks(view: { nodeKinds?: string[]; edgeKinds?: string[] } | undefined): Block[] {
  if (!view) return [];
  const blocks: Block[] = [];
  if (view.nodeKinds?.length) blocks.push(createBlock('node-kinds', { kinds: view.nodeKinds }));
  if (view.edgeKinds?.length) blocks.push(createBlock('edge-kinds', { kinds: view.edgeKinds }));
  return blocks;
}
