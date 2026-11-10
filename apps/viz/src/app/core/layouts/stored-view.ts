import type { Block } from '../pipeline/block';
import type { LibraryOptions } from '../pipeline/libraries';
import type { ClusterState } from '../cluster/cluster-state';
import type { PhysicsConfig, VisualConfig } from '../visual-config';

/** How a project is shown, kept in its `config.json` so that a reload or a new analysis brings it back. */
export interface StoredView {
  blocks: readonly Block[];
  libraries: LibraryOptions;
  cluster: ClusterState;
  visual: VisualConfig;
  physics: PhysicsConfig;
}
