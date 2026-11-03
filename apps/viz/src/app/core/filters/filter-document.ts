import type { Block } from '../pipeline/block';
import { keptKinds, withKinds } from '../pipeline/filter-presets';
import { createBlock, stageOfBlock } from '../pipeline/registry';
import type { LayoutBlock } from '../layouts/layout-document';
import type { DeepPartial } from '../util/deep-merge';
import { DEFAULT_PHYSICS_CONFIG, DEFAULT_VISUAL_CONFIG, type PhysicsConfig, type VisualConfig } from '../visual-config';

/**
 * What the view shows, as stored in a yaml file by the server: which kinds of node and of link, whether the links of
 * the hierarchy and the labels are drawn, and further filter blocks. Where things stand (placement) and how they look
 * (style) are left to the other two axes.
 */
export interface FilterDocument {
  name: string;
  description?: string;
  nodeKinds: string[];
  edgeKinds: string[];
  /** Whether the links of the hierarchy (what contains what) are drawn. */
  hierarchyLinks?: boolean;
  /** Which labels are written: those of the nodes, those of the clusters. */
  labels?: { nodes?: boolean; clusters?: boolean };
  /** Further filter blocks, replacing the other filters of the view. */
  blocks?: LayoutBlock[];
}

export interface FilterLabels {
  nodes: boolean;
  clusters: boolean;
}

export interface AppliedFilter {
  blocks: Block[];
  hierarchyLinks: boolean;
  labels: FilterLabels;
}

/** The kinds the graph has: a filter only names what it keeps among them. */
export interface GraphKinds {
  nodes: readonly string[];
  edges: readonly string[];
}

const KIND_BLOCKS = new Set(['node-kinds', 'edge-kinds']);
/** Blocks that follow the navigation or the size of the graph rather than a way to read the code. */
const KEPT_BLOCKS = new Set(['auto-detail', 'within-clusters']);

/** The blocks the filter decides, as opposed to the analysis a placement relies on. */
export const isFilterBlock = (block: Block): boolean => stageOfBlock(block.type) === 'filter' || KIND_BLOCKS.has(block.type);

const isExtraFilter = (block: Block) => stageOfBlock(block.type) === 'filter' && !KIND_BLOCKS.has(block.type) && !KEPT_BLOCKS.has(block.type);

/** The blocks once the filter is applied: its kinds and extra blocks, and the other blocks as they were. */
export function applyFilter(filter: FilterDocument, current: readonly Block[], kinds: GraphKinds): AppliedFilter {
  const nodes = kinds.nodes.filter((kind) => filter.nodeKinds.includes(kind));
  const edges = kinds.edges.filter((kind) => filter.edgeKinds.includes(kind));
  const extra = (filter.blocks ?? []).map(({ type, params, enabled }): Block => ({ ...createBlock(type, params), enabled: enabled ?? true }));
  const kept = current.filter((block) => !isExtraFilter(block));
  const detail = kept.findIndex((block) => block.type === 'auto-detail');
  const withExtra = detail < 0 ? [...kept, ...extra] : [...kept.slice(0, detail), ...extra, ...kept.slice(detail)];
  return {
    blocks: withKinds(withKinds(withExtra, 'node-kinds', nodes), 'edge-kinds', edges),
    hierarchyLinks: filter.hierarchyLinks ?? false,
    labels: { nodes: filter.labels?.nodes ?? true, clusters: filter.labels?.clusters ?? true },
  };
}

export interface FilterState {
  blocks: readonly Block[];
  hierarchyLinks: boolean;
  labels: FilterLabels;
}

/** The filter that restores `state`. */
export function captureFilter(name: string, description: string | undefined, state: FilterState, kinds: GraphKinds): FilterDocument {
  const extra = state.blocks.filter(isExtraFilter).map(({ type, params, enabled }) => ({ type, params, ...(enabled ? {} : { enabled: false }) }));
  return {
    name,
    ...(description ? { description } : {}),
    nodeKinds: [...keptKinds(state.blocks, 'node-kinds', kinds.nodes)],
    edgeKinds: [...keptKinds(state.blocks, 'edge-kinds', kinds.edges)],
    hierarchyLinks: state.hierarchyLinks,
    labels: state.labels,
    ...(extra.length > 0 ? { blocks: extra } : {}),
  };
}

/** What the filter owns in the visual and physics settings, which placements and styles leave as it is. */
export function ownedByFilter(visual: VisualConfig, physics: PhysicsConfig): { visual: DeepPartial<VisualConfig>; physics: Partial<PhysicsConfig> } {
  return {
    visual: { text: { isVisible: visual.text.isVisible }, links: { hierarchy: { isVisible: visual.links.hierarchy.isVisible } } },
    physics: { showClusterNames: physics.showClusterNames },
  };
}

/** The visual settings with those the filter owns at their defaults, so that a style never writes them. */
export const withoutFilterSettings = (visual: VisualConfig): VisualConfig => ({
  ...visual,
  text: { ...visual.text, isVisible: DEFAULT_VISUAL_CONFIG.text.isVisible },
  links: { ...visual.links, hierarchy: { ...visual.links.hierarchy, isVisible: DEFAULT_VISUAL_CONFIG.links.hierarchy.isVisible } },
});

export const withoutFilterPhysics = (physics: PhysicsConfig): PhysicsConfig => ({ ...physics, showClusterNames: DEFAULT_PHYSICS_CONFIG.showClusterNames });
