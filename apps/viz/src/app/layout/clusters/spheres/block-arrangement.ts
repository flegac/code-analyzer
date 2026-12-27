import type { Point } from '../operations/point';

/** The room a block takes, before it is placed. */
export interface BlockSize {
  id: string;
  width: number;
  height: number;
}

export interface BlockArrangement {
  layers: ReadonlyMap<string, number>;
  /** Where the middle of each block goes. */
  centers: ReadonlyMap<string, Point>;
  /** How far a block may move vertically without leaving the height of its row. */
  slack: ReadonlyMap<string, number>;
}
