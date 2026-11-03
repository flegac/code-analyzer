import { type ClusterState, DEFAULT_CLUSTER_STATE } from '../cluster/cluster-state';
import type { Block, Params } from '../pipeline/block';
import { isFilterBlock, withoutFilterPhysics } from '../filters/filter-document';
import { createBlock } from '../pipeline/registry';
import { type DeepPartial, deepMerge } from '../util/deep-merge';
import { diffFrom } from '../util/diff';
import { DEFAULT_PHYSICS_CONFIG, type PhysicsConfig } from '../visual-config';

export interface LayoutBlock {
  type: string;
  params?: Params;
  /** Defaults to true. */
  enabled?: boolean;
}

/**
 * Where the nodes and the clusters stand, as stored in a yaml file by the server: the analysis blocks the placement
 * relies on (communities, usage), how the nodes are grouped, and the placement settings that differ from the
 * defaults. What is shown (filter) and how it looks (style) are left to the other two axes.
 */
export interface LayoutDocument {
  name: string;
  description?: string;
  blocks?: LayoutBlock[];
  /** How the nodes are grouped (colours, cluster spheres). */
  cluster?: Partial<ClusterState>;
  physics?: DeepPartial<PhysicsConfig>;
}

/** What a placement sets on the view. */
export interface AppliedLayout {
  blocks: Block[];
  cluster: ClusterState;
  physics: PhysicsConfig;
}

/** Turns a placement into the state of the view: its analysis blocks, then the filters of the view as they are. */
export function applyLayout(layout: LayoutDocument, current: readonly Block[], currentPhysics: PhysicsConfig = DEFAULT_PHYSICS_CONFIG): AppliedLayout {
  const own = (layout.blocks ?? [])
    .map(({ type, params, enabled }): Block => ({ ...createBlock(type, params), enabled: enabled ?? true }))
    .filter((block) => !isFilterBlock(block));
  return {
    blocks: [...own, ...current.filter(isFilterBlock)],
    cluster: { ...DEFAULT_CLUSTER_STATE, ...layout.cluster },
    physics: { ...deepMerge(DEFAULT_PHYSICS_CONFIG, layout.physics), showClusterNames: currentPhysics.showClusterNames },
  };
}

export interface LayoutState {
  blocks: readonly Block[];
  cluster: ClusterState;
  physics: PhysicsConfig;
}

/** The placement that restores `state`: only what differs from the defaults is written. */
export function captureLayout(name: string, description: string, state: LayoutState): LayoutDocument {
  return {
    name,
    ...(description ? { description } : {}),
    blocks: state.blocks.filter((block) => !isFilterBlock(block)).map(({ type, params, enabled }) => ({ type, params, ...(enabled ? {} : { enabled: false }) })),
    ...withKey('cluster', diffFrom(state.cluster, DEFAULT_CLUSTER_STATE)),
    ...withKey('physics', diffFrom(withoutFilterPhysics(state.physics), DEFAULT_PHYSICS_CONFIG)),
  };
}

const withKey = <K extends string, V>(key: K, value: V | undefined) => (value === undefined ? {} : ({ [key]: value } as Record<K, V>));
