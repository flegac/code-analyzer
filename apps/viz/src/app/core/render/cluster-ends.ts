import { GraphNode } from '../../graph/model/graph-node';

/** The ends a link is drawn between: the nodes it joins, or what stands for them. */
export interface LinkEnds {
  source: GraphNode;
  target: GraphNode;
}

/** Where a link ends instead of at the nodes it joins; `null` for the nodes themselves. */
export type EndsAt = (source: GraphNode, target: GraphNode) => LinkEnds;

/**
 * What a link to another cluster stops at, in a Data Vault: the frame of the cluster (a hub or a link, by convention,
 * is at that end), not the card of that hub or link. It is a card as big as the frame, at its middle, which the link
 * aims at and stops at the border of; `place` moves it when the frame does.
 */
export class ClusterEnd {
  readonly node: GraphNode;
  private readonly extent = { width: 0, height: 0 };

  constructor(readonly key: string) {
    this.node = new GraphNode(`\u0000cluster:${key}`);
    const extent = this.extent;
    this.node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => extent, rowOffset: () => null, isFrame: true };
  }

  place(center: { x: number; y: number; z: number }, width: number, height: number): void {
    this.node.x = center.x;
    this.node.y = center.y;
    this.node.z = center.z;
    this.node.placed = true;
    this.extent.width = width;
    this.extent.height = height;
  }
}
