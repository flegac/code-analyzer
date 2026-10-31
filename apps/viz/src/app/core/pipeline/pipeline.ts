import type { CodeGraph } from '../graph/code-graph';
import type { Block, BlockOutput, PipelineResult, StepResult } from './block';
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
  return { graph, steps };
}
