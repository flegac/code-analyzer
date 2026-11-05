import type { Point } from './cluster-bounds';

/** One sub-project drawn as a block of the architecture: its own rendering inside a labelled frame. */
export interface ProjectBlock {
  id: string;
  /** What the frame says. */
  label: string;
  /** Languages of its files, the most used first. */
  languages: readonly string[];
  /** 0 for the layer that uses the others; higher ones are what the layers above rely on. */
  layer: number;
  center: Point;
  width: number;
  height: number;
  depth: number;
  nodeCount: number;
}
