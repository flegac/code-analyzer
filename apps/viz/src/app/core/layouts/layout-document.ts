import { type ClusterState, DEFAULT_CLUSTER_STATE } from '../cluster/cluster-state';
import type { Block, Params } from '../pipeline/block';
import { DEFAULT_LIBRARIES, type LibraryOptions } from '../pipeline/libraries';
import { createBlock, stageOfBlock } from '../pipeline/registry';
import { type DeepPartial, deepMerge } from '../util/deep-merge';
import { diffFrom } from '../util/diff';
import {
  DEFAULT_PHYSICS_CONFIG,
  DEFAULT_VISUAL_CONFIG,
  type PhysicsConfig,
  type VisualConfig,
} from '../visual-config';

export interface LayoutBlock {
  type: string;
  params?: Params;
  /** Defaults to true. */
  enabled?: boolean;
}

/**
 * A reloadable configuration of the view, as stored in a yaml file by the server: the blocks, and the
 * visual and physics settings that differ from the defaults. Whatever it leaves out is reset to the default.
 */
export interface LayoutDocument {
  name: string;
  description?: string;
  blocks?: LayoutBlock[];
  libraries?: Partial<LibraryOptions>;
  /** How the nodes are grouped (colours, cluster spheres). */
  cluster?: Partial<ClusterState>;
  visual?: DeepPartial<VisualConfig>;
  physics?: DeepPartial<PhysicsConfig>;
}

/** What a layout sets on the view. */
export interface AppliedLayout {
  blocks: Block[];
  libraries: LibraryOptions;
  cluster: ClusterState;
  visual: VisualConfig;
  physics: PhysicsConfig;
}

const isFilter = (block: Block) => stageOfBlock(block.type) === 'filter';
const isDetail = (block: Block) => block.type === 'auto-detail';

/**
 * Turns a layout into the state of the view. A layout without filters keeps the current ones, so that
 * changing the way to read the code never drops what the user cut out.
 */
export function applyLayout(layout: LayoutDocument, current: readonly Block[]): AppliedLayout {
  const own = (layout.blocks ?? []).map(({ type, params, enabled }): Block => ({ ...createBlock(type, params), enabled: enabled ?? true }));
  const chosen = own.some(isFilter) ? own.filter(isFilter) : current.filter(isFilter);
  // how much to show depends on the graph rather than on the way to read it: a layout without one keeps the current
  const detail = own.find(isDetail) ?? current.find(isDetail);
  const filters = [...chosen.filter((block) => !isDetail(block)), ...(detail ? [detail] : [])];
  return {
    blocks: [...own.filter((block) => !isFilter(block)), ...filters],
    libraries: { ...DEFAULT_LIBRARIES, ...layout.libraries },
    cluster: { ...DEFAULT_CLUSTER_STATE, ...layout.cluster },
    visual: deepMerge(DEFAULT_VISUAL_CONFIG, layout.visual),
    physics: deepMerge(DEFAULT_PHYSICS_CONFIG, layout.physics),
  };
}

export interface LayoutState {
  blocks: readonly Block[];
  libraries: LibraryOptions;
  cluster: ClusterState;
  visual: VisualConfig;
  physics: PhysicsConfig;
}

/** The layout that restores `state`: only what differs from the defaults is written. */
export function captureLayout(name: string, description: string, state: LayoutState): LayoutDocument {
  const librariesDiff = diffFrom(state.libraries, DEFAULT_LIBRARIES);
  return {
    name,
    ...(description ? { description } : {}),
    blocks: state.blocks.map(({ type, params, enabled }) => ({ type, params, ...(enabled ? {} : { enabled: false }) })),
    ...(librariesDiff ? { libraries: librariesDiff } : {}),
    ...withKey('cluster', diffFrom(state.cluster, DEFAULT_CLUSTER_STATE)),
    ...withKey('visual', diffFrom(state.visual, DEFAULT_VISUAL_CONFIG)),
    ...withKey('physics', diffFrom(state.physics, DEFAULT_PHYSICS_CONFIG)),
  };
}

const withKey = <K extends string, V>(key: K, value: V | undefined) => (value === undefined ? {} : ({ [key]: value } as Record<K, V>));
