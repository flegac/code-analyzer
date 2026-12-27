import type { Point } from '../../clusters/operations/cluster-bounds';
import type { CodeGraph } from '../../../graph/model/code-graph';
import type { SphereSystem } from '../../clusters/spheres/sphere-systems';
import { middles } from './place-whole';
import type { Placement } from './placement';

/** A placement as it crosses to another thread: data only, the lookups worked out for the nodes of its graph. */
export interface PlacementWire extends Omit<Placement, 'systemOf' | 'blockOf' | 'positionOf'> {
  /** The system of each node, among `systems` (the same objects, which a structured clone keeps). */
  systemOfId: ReadonlyMap<string, SphereSystem>;
  blockOfId: ReadonlyMap<string, string | null>;
  /** Where each node is drawn, and where when it is closed if that is elsewhere. */
  open: ReadonlyMap<string, Point>;
  closed: ReadonlyMap<string, Point>;
}

export function toWire(placement: Placement, graph: CodeGraph): PlacementWire {
  const systemOfId = new Map<string, SphereSystem>();
  const blockOfId = new Map<string, string | null>();
  const open = new Map<string, Point>();
  const closed = new Map<string, Point>();
  // the folders the graph shows without laying them out are drawn at the middle of what they hold
  const ids = new Set([...graph.nodes.map((node) => node.id), ...placement.positions.keys(), ...middles(placement.positions).keys()]);
  for (const id of ids) {
    const system = placement.systemOf(id);
    if (system) systemOfId.set(id, system);
    const block = placement.blockOf(id);
    if (block !== undefined) blockOfId.set(id, block);
    const at = placement.positionOf(id);
    if (at) open.set(id, at);
    const shut = placement.positionOf(id, true);
    if (shut && !(at && shut.x === at.x && shut.y === at.y && shut.z === at.z)) closed.set(id, shut);
  }
  const { kind, systems, solarClusters, blocks, languageBoxes, positions } = placement;
  return { kind, systems, solarClusters, blocks, languageBoxes, positions, systemOfId, blockOfId, open, closed };
}

/** The wire each placement was read from, to keep it as it came. */
const wires = new WeakMap<Placement, PlacementWire>();

export function fromWire(wire: PlacementWire): Placement {
  const { systemOfId, blockOfId, open, closed, ...data } = wire;
  const placement: Placement = {
    ...data,
    systemOf: (id) => systemOfId.get(id),
    blockOf: (id) => blockOfId.get(id),
    positionOf: (id, isClosed = false) => (isClosed ? (closed.get(id) ?? open.get(id)) : open.get(id)),
  };
  wires.set(placement, wire);
  return placement;
}

/** A placement as data, to keep: the wire it was read from, else worked out for the nodes of `graph`. */
export const wireOf = (placement: Placement, graph: CodeGraph): PlacementWire => wires.get(placement) ?? toWire(placement, graph);
