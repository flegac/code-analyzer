import type { ProjectBlock } from '../cluster/project-block';
import { GraphNode } from '../graph/graph-node';
import { VAULT_LAYERS } from '../graph/vault';

/** The id of the stand-in a link to a layer that is not next to its own reaches: the box of that layer. */
export const layerBoxId = (layer: string): string => `\u0000layer:${layer}`;

/** The attribute of a stand-in for the box of a layer: the box, and the row of boxes it stands in (see `BoxEntry`). */
export const BOX_ENTRY = 'boxEntry';

/** A box, by its middle and its half sides, in the scene. */
export interface EntryBox {
  center: { x: number; y: number; z: number };
  halfWidth: number;
  halfHeight: number;
}

/**
 * How a link reaches the box of a layer: from below, through its bottom side, having gone under the boxes of the row
 * between its two ends (`row`, all the boxes of the layers), rather than across them.
 */
export interface BoxEntry {
  box: EntryBox;
  row: readonly EntryBox[];
}

const entryBox = (block: ProjectBlock): EntryBox => ({ center: block.center, halfWidth: block.width / 2, halfHeight: block.height / 2 });

/** A stand-in node for the box of a layer: a card as big as the box, which a link reaches from below. */
function boxNode(block: ProjectBlock, row: readonly EntryBox[]): GraphNode {
  const node = new GraphNode(layerBoxId(block.id), block.center);
  const extent = { width: block.width, height: block.height };
  node.meshes = { setLabelVisible() {}, labelSize: () => null, recolor() {}, resize() {}, cardExtent: () => extent, rowOffset: () => null };
  node.write(BOX_ENTRY, { box: entryBox(block), row } satisfies BoxEntry);
  return node;
}

/** The layers the data flows through, in that order: the others (reference data) stand beside them and keep their links as they are. */
const FLOW = new Set<string>(VAULT_LAYERS.slice(0, VAULT_LAYERS.indexOf('Information Mart') + 1));

/** The ends a link between the layers of a Data Vault is drawn between, its arrow from `source` to `target`. */
export interface LayerEnds {
  source: GraphNode;
  target: GraphNode;
}

/**
 * Where the links between the layers of a Data Vault are drawn. Between two layers the data flows through, a link
 * points back against the flow, from the later layer to the earlier one (a raw vault hub to the staging table it is
 * loaded from, whichever of the two refers to the other). It ends at the card it reaches when the layer of that card
 * is next to its own (a mart to the business vault), at the box of its layer otherwise (a mart to the raw vault),
 * reached from below, so that the far references do not cross the whole drawing. The layers are `blocks`, in the row
 * they stand in; `layerOf` tells the layer of a card.
 */
export function layerTargets(blocks: readonly ProjectBlock[], layerOf: (node: GraphNode) => string | null): (source: GraphNode, target: GraphNode) => LayerEnds {
  const order = [...blocks].sort((a, b) => a.center.x - b.center.x);
  const rank = new Map(order.map((block, index) => [block.id, index] as const));
  const row = order.map(entryBox);
  const boxes = new Map(order.map((block) => [block.id, boxNode(block, row)] as const));
  return (source, target) => {
    let [from, to] = [layerOf(source), layerOf(target)];
    if (from === null || to === null || from === to) return { source, target };
    let [a, b] = [rank.get(from), rank.get(to)];
    if (a === undefined || b === undefined) return { source, target };
    // against the flow of the data: from the later layer to the earlier one
    if (FLOW.has(from) && FLOW.has(to) && a < b) {
      [source, target, from, to, a, b] = [target, source, to, from, b, a];
    }
    if (Math.abs(a - b) <= 1) return { source, target };
    return { source, target: boxes.get(to) ?? target };
  };
}
