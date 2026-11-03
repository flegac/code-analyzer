import type { CodeGraph } from '../graph/code-graph';
import type { Block, BlockOutput, PipelineResult, StepResult } from './block';
import { keepNodes } from './graph-ops';
import { definitionOf } from './registry';

const isOutput = (value: CodeGraph | BlockOutput): value is BlockOutput => 'info' in value && 'graph' in value;

/**
 * Applies the enabled blocks in order. A block that throws is reported in its step and skipped,
 * so one bad parameter never blanks the whole view.
 */
export function runPipeline(source: CodeGraph, blocks: readonly Block[]): PipelineResult {
  let graph = source;
  const steps: StepResult[] = [];

  for (const block of blocks) {
    if (!block.enabled) {
      steps.push({ blockId: block.id, nodes: graph.nodes.length, edges: graph.edges.length });
      continue;
    }
    const definition = definitionOf(block.type);
    try {
      if (!definition) throw new Error(`Unknown block type "${block.type}"`);
      const output = definition.apply(graph, block.params);
      graph = isOutput(output) ? output.graph : output;
      steps.push({ blockId: block.id, nodes: graph.nodes.length, edges: graph.edges.length, info: isOutput(output) ? output.info : undefined });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      steps.push({ blockId: block.id, nodes: graph.nodes.length, edges: graph.edges.length, error: message });
    }
  }
  return { graph: withoutClosedStructure(graph, blocks), steps };
}

/**
 * Folders and files closed by the level of detail stand in for what they hold. When the view shows no folder, file or
 * type (a reading of data and operations), such a stand-in has no place in it: it would be a structure node among data.
 * `blocks` are all those of the pipeline, also when it is run in stages: the kinds of node are chosen before the level of detail.
 */
export function withoutClosedStructure(graph: CodeGraph, blocks: readonly Block[]): CodeGraph {
  const kinds = blocks.find((block) => block.type === 'node-kinds' && block.enabled)?.params['kinds'];
  if (!Array.isArray(kinds) || kinds.includes('package') || kinds.includes('module')) return graph;
  return keepNodes(graph, (node) => !(node.kind === 'package' && node.attrs?.['collapsed'] === true));
}

/**
 * Moves a block `offset` places among the blocks `inGroup` accepts (negative: earlier), the other
 * blocks keeping their place. Returns the same array when the block cannot move.
 */
export function moveWithin(blocks: readonly Block[], id: string, offset: number, inGroup: (block: Block) => boolean): readonly Block[] {
  const slots = blocks.flatMap((block, position) => (inGroup(block) ? [position] : []));
  const from = slots.findIndex((position) => blocks[position].id === id);
  const to = from + offset;
  if (from < 0 || to < 0 || to >= slots.length) return blocks;

  const group = slots.map((position) => blocks[position]);
  group.splice(to, 0, ...group.splice(from, 1));
  const next = [...blocks];
  slots.forEach((position, index) => (next[position] = group[index]));
  return next;
}
