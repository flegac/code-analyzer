/** Height of a name on the screen, as a share of the screen, from the smallest to the biggest. */
export interface ShareRange {
  min: number;
  max: number;
}

/** The names of the clusters: a narrow range, so that none is huge and the smaller ones stay readable. */
export const CLUSTER_NAME_SHARE: ShareRange = { min: 0.022, max: 0.034 };
/** The names of the clusters inside the clusters. */
export const SUB_NAME_SHARE: ShareRange = { min: 0.014, max: 0.024 };

/** Where `value` stands between `low` and `high` on a log scale, from 0 to 1: a cluster ten times bigger is not ten times more important to the eye. */
export function logPosition(value: number, low: number, high: number): number {
  if (!(high > low) || !(low > 0)) return 0.5;
  return Math.min(1, Math.max(0, Math.log(value / low) / Math.log(high / low)));
}

/** The size of a name for a place from 0 to 1 in the range of sizes. */
export const shareAt = (position: number, { min, max }: ShareRange): number => min + (max - min) * position;

/**
 * The size of the names in the scene itself, as a share of `reference` (the height of the text of a project title):
 * they grow and shrink with the rest when zooming, and stay in proportion with the project block they are in.
 */
export const CLUSTER_NAME_WORLD: ShareRange = { min: 0.35, max: 0.6 };
export const SUB_NAME_WORLD: ShareRange = { min: 0.22, max: 0.38 };
/** Height on the screen, in pixels, of the names: they follow the scene between these bounds (guessed from afar, never huge close up). */
export const CLUSTER_NAME_PX = { min: 7, max: 20 } as const;
export const SUB_NAME_PX = { min: 6, max: 14 } as const;
