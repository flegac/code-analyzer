export interface LayerOptions {
  /** Most layers. */
  depth: number;
  /** Radius of a node. */
  unit: number;
  /** Every layer is wanted, whatever the number of nodes: each is a dimension (data, operations...) of its own. */
  fixedLayers?: boolean;
  /** Room around each node and between layers, as a multiple of the tightest one (default 1). */
  spacing?: number;
}

/** Room kept around a sphere, in node radii. */
export const MARGIN = 1.8;
/** Gap between two layers of nodes, in node radii. */
const LAYER_STEP = 2.4;
/** Room a node takes on a sphere, as a radius in node radii. */
const NODE_SPACE = 2.6;
/** A cluster gets another layer for about this many more nodes. */
const NODES_PER_LAYER = 10;

/** Radii of the spheres holding `count` nodes around something that reaches `inner` from the middle. */
export function ownLayers(count: number, inner: number, { depth, unit, fixedLayers = false, spacing = 1 }: LayerOptions): number[] {
  if (count === 0) return [];
  const layers = fixedLayers ? Math.max(1, depth) : Math.max(1, Math.min(depth, Math.ceil(count / NODES_PER_LAYER)));
  const step = LAYER_STEP * spacing * unit;
  const fits = (first: number) => {
    let room = 0;
    for (let layer = 0; layer < layers; layer++) room += capacity(first + layer * step, unit * spacing);
    return room >= count;
  };
  let first = Math.max(unit * MARGIN, inner > 0 ? inner + unit * MARGIN : 0);
  while (!fits(first)) first += unit * 0.25;
  return Array.from({ length: layers }, (_, layer) => first + layer * step);
}

/** How many nodes a sphere of `radius` holds without them touching. */
const capacity = (radius: number, unit: number): number => (4 * Math.PI * radius * radius) / (Math.PI * (NODE_SPACE * unit) ** 2);

