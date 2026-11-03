import type { Block } from './block';
import { createBlock } from './registry';

type KindsBlock = 'node-kinds' | 'edge-kinds';

/** The kinds the block of that type lets through, `all` when there is none (or it is off). */
export function keptKinds(blocks: readonly Block[], type: KindsBlock, all: readonly string[]): readonly string[] {
  const block = blocks.find((candidate) => candidate.type === type && candidate.enabled);
  const kinds = block?.params['kinds'];
  return Array.isArray(kinds) ? (kinds as string[]) : all;
}

/** The blocks with the block of that type set to `kinds`; one is added, before the level of detail, when missing. */
export function withKinds(blocks: readonly Block[], type: KindsBlock, kinds: readonly string[]): Block[] {
  const existing = blocks.find((candidate) => candidate.type === type);
  if (existing) return blocks.map((block) => (block === existing ? { ...block, enabled: true, params: { ...block.params, kinds: [...kinds] } } : block));

  const added = createBlock(type, { kinds: [...kinds] });
  const detail = blocks.findIndex((candidate) => candidate.type === 'auto-detail');
  return detail < 0 ? [...blocks, added] : [...blocks.slice(0, detail), added, ...blocks.slice(detail)];
}
