import type { Point } from './cluster-bounds';
import type { CaptionLayout } from '../projects/project-blocks';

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
  /** The whole block: the band of the caption on top, the rendering below it. */
  width: number;
  height: number;
  /** The caption, in a band of its own above the rendering. */
  caption: CaptionLayout;
  depth: number;
  nodeCount: number;
}
