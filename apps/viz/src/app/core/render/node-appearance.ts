import type { GraphNode } from '../../graph/model/graph-node';
import type { VisualConfig } from '../../views/model/visual-config';

/** What the meshes of a node need to know of how the nodes are drawn: the visual service provides it. */
export interface NodeAppearance {
  config(): VisualConfig;
  /** The radius a node of this size gets in the scene. */
  expectedRadius(value?: number): number;
  textSize(node: GraphNode): number;
  textFormatter(parts: string[]): string;
  visibleMesh(node: GraphNode): boolean;
  visibleText(node: GraphNode): boolean;
}

/** The links a node takes part in, by kind. */
export interface LinkDegrees {
  relation: number;
  hierarchy: number;
}

/** A node is drawn when a displayed link reaches it: no link ever ends on nothing. */
export const isReached = ({ relation, hierarchy }: LinkDegrees, hierarchyShown: boolean): boolean =>
  relation > 0 || (hierarchyShown && hierarchy > 0);
