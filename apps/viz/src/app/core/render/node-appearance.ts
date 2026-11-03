import type { GraphNode } from '../graph/graph-node';
import type { VisualConfig } from '../visual-config';

/** What the meshes of a node need to know of how the nodes are drawn: the visual service provides it. */
export interface NodeAppearance {
  config(): VisualConfig;
  textSize(node: GraphNode): number;
  textFormatter(parts: string[]): string;
  visibleMesh(node: GraphNode): boolean;
  visibleText(node: GraphNode): boolean;
}
