/** What the cluster settings show; kept here so it survives panel changes and tab switches. */
export interface ClusterState {
  /** Which control decided the colour groups last. */
  groupBy: 'hierarchy' | 'depth' | 'attribute' | 'ward';
  attribute: string | null;
  colorDepth: number;
  colorClusters: number;
  collapseDepth: number;
}

export const DEFAULT_CLUSTER_STATE: ClusterState = {
  groupBy: 'hierarchy',
  attribute: null,
  colorDepth: 3,
  colorClusters: 5,
  collapseDepth: 5,
};
