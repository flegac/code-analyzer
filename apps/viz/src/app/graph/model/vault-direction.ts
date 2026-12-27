import type { GraphNode } from './graph-node';
import { type VaultKind, VAULT_ATTRIBUTE, VAULT_LAYER_ATTRIBUTE, layerRank } from './vault';

/** The layer an arrow visually leaves: the end it starts from, or the other one when the relation is reversed. */
export function arrowLayer(source: GraphNode, target: GraphNode): string | null {
  return (flipsVaultArrow(source, target) ? target : source).read<string>(VAULT_LAYER_ATTRIBUTE);
}

/**
 * How a table stands in a vault relation: a link knows the hubs it joins, a hub knows its satellites and a link also
 * knows its own satellites. The arrow goes from the one that knows to the one known.
 */
const KNOWS: Record<VaultKind, number> = { link: 0, pit: 0.5, bridge: 0.5, hub: 1, satellite: 2, other: 3 };

/**
 * Whether the arrowhead of a reference belongs at the end it leaves (the row of its key) rather than at the table it
 * reaches. A link is drawn from the table that holds the key to the one it refers to; in a Data Vault the arrow instead
 * follows the relation: across layers it goes from the layer on the right to the one on the left (mart, business vault,
 * raw vault, staging, landing), always towards `Other` which stands beside them, and among the tables of a vault from
 * a link to a hub, and from a link or a hub to a satellite. Other links keep the way they are drawn.
 */
export function flipsVaultArrow(source: GraphNode, target: GraphNode): boolean {
  const from = source.read<string>(VAULT_LAYER_ATTRIBUTE);
  const to = target.read<string>(VAULT_LAYER_ATTRIBUTE);
  if (from !== null && to !== null && from !== to) {
    // `Other` is a sink: every layer points to it, never the other way
    if (from === 'Other') return true;
    if (to === 'Other') return false;
    // the layers lie left to right in the flow of the data, the relation is read back from right to left
    return layerRank(from) < layerRank(to);
  }
  const sourceKind = source.read<VaultKind>(VAULT_ATTRIBUTE);
  const targetKind = target.read<VaultKind>(VAULT_ATTRIBUTE);
  if (sourceKind === null || targetKind === null) return false;
  // a relation goes from the lower rank to the higher one: drawn backwards, its arrow turns to the end it leaves
  return KNOWS[sourceKind] > KNOWS[targetKind];
}
