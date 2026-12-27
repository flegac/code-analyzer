/** What several specs build the same way. */

import type { CodeEdge, CodeGraph, CodeGraphMeta, CodeNode } from '../app/graph/model/code-graph';
import { GraphNode } from '../app/graph/model/graph-node';

interface At {
  x: number;
  y: number;
  z: number;
}

export const distance = (a: At, b: At): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/** A graph of these nodes and edges; `meta` for what a test reads of it. */
export const graphOf = (nodes: CodeNode[], edges: CodeEdge[] = [], meta: Partial<CodeGraphMeta> = {}): CodeGraph =>
  ({ schema: 'code-graph/3', meta: { name: 't', ...meta }, nodes, edges }) as CodeGraph;

export interface CardSize {
  width: number;
  height: number;
  /** The height of the rows links may leave from. */
  rows?: Record<string, number>;
}

/** A placed node of radius 1, drawn as a card when one is given. */
export function drawn(id: string, x: number, y = 0, card?: CardSize): GraphNode {
  const node = new GraphNode(id);
  Object.assign(node, { x, y, z: 0 });
  node.write('radius', 1);
  if (card) node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => card, rowOffset: (member) => card.rows?.[member] ?? null };
  return node;
}

export const card = (id: string, x: number, y = 0, width = 10, height = 6): GraphNode => drawn(id, x, y, { width, height });
