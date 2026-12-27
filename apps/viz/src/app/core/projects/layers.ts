export interface LayerOptions {
  /** Most layers. */
  depth: number;
  /** Radius of a node. */
  unit: number;
  /** Every layer is wanted, whatever the number of nodes: each is a dimension (data, operations...) of its own. */
  fixedLayers?: boolean;
  /** Room around each node and between layers, as a multiple of the tightest one (default 1). */
  spacing?: number;
  /** How far the widest node (a card) of each layer (0 innermost, of `layers`) reaches beyond its place; points without. */
  reach?: LayerReach;
  /** The surface the cards of each layer need to be told apart; none for points. */
  spread?: LayerSpread;
}

export type LayerReach = (layer: number, layers: number) => number;
export type LayerSpread = (layer: number, layers: number) => number;

/** What the nodes of a system take beyond their number: the reach of the widest of each layer, and what sits at the middle. */
export interface SystemRoom {
  reach: LayerReach;
  core: number;
  spread?: LayerSpread;
}

export const POINTS: SystemRoom = { reach: () => 0, core: 0 };

/** How far the nodes on the outermost of `radii` reach beyond it. */
export const outerReach = (radii: readonly number[], reach: LayerReach = POINTS.reach): number => (radii.length > 0 ? reach(radii.length - 1, radii.length) : 0);

/** Room kept around a sphere, in node radii. */
export const MARGIN = 1.8;
/** Gap between two layers of nodes, in node radii. */
const LAYER_STEP = 2.4;
/** Room a node takes on a sphere, as a radius in node radii. */
const NODE_SPACE = 2.6;
/** A cluster gets another layer for about this many more nodes. */
const NODES_PER_LAYER = 10;

/** Radii of the spheres holding `count` nodes around something that reaches `inner` from the middle. */
export function ownLayers(count: number, inner: number, { depth, unit, fixedLayers = false, spacing = 1, reach = POINTS.reach, spread = () => 0 }: LayerOptions): number[] {
  if (count === 0) return [];
  const layers = fixedLayers ? Math.max(1, depth) : Math.max(1, Math.min(depth, Math.ceil(count / NODES_PER_LAYER)));
  // the cards of two layers in the same direction must clear each other
  const steps = Array.from({ length: layers }, (_, layer) =>
    layer === 0 ? 0 : Math.max(LAYER_STEP * spacing * unit, reach(layer - 1, layers) + reach(layer, layers) + unit * MARGIN),
  );
  const radiiFrom = (first: number) => steps.reduce<number[]>((radii, step, layer) => [...radii, layer === 0 ? first : radii[layer - 1] + step], []);
  const fits = (first: number) => {
    const radii = radiiFrom(first);
    const cardsFit = radii.every((radius, layer) => 4 * Math.PI * radius * radius >= spread(layer, layers));
    return cardsFit && radii.reduce((room, radius) => room + capacity(radius, unit * spacing), 0) >= count;
  };
  let first = Math.max(unit * MARGIN, inner > 0 ? inner + unit * MARGIN + reach(0, layers) : 0);
  while (!fits(first)) first += unit * 0.25;
  return radiiFrom(first);
}

/** How many nodes a sphere of `radius` holds without them touching. */
const capacity = (radius: number, unit: number): number => (4 * Math.PI * radius * radius) / (Math.PI * (NODE_SPACE * unit) ** 2);

