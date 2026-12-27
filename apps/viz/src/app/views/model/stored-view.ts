import type { Block } from '../operations/block';
import type { LibraryOptions } from '../operations/libraries';
import type { ClusterState } from '../../layout/clusters/operations/cluster-state';
import type { PhysicsConfig, VisualConfig } from './visual-config';

/** The entries of the catalogues the view was last set to: what the pickers say. */
export interface AppliedViews {
  layout: string | null;
  filter: string | null;
  style: string | null;
}

/** How a project is shown, kept in its `config.json` so that a reload or a new analysis brings it back. */
export interface StoredView {
  blocks: readonly Block[];
  libraries: LibraryOptions;
  cluster: ClusterState;
  visual: VisualConfig;
  physics: PhysicsConfig;
  applied?: AppliedViews;
  /** Whether the tests are left out of the view. */
  hideTests?: boolean;
}
