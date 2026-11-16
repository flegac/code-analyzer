import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';
import { KEY_TARGETS, decodeKeys, keyTowards } from '../graph/table-keys';
import { borderDistance } from './card-border';

/** The axes of the screen: the cards face the camera, so their borders lie along them. */
export interface ScreenAxes {
  right: THREE.Vector3;
  up: THREE.Vector3;
}

const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
const middleOf = (node: GraphNode, into: THREE.Vector3): THREE.Vector3 => into.set(finite(node.x), finite(node.y), finite(node.z));

/** The distance from the middle of a node to its border along `direction`: the edge of a card, the radius of a plain node. */
export function reachOf(node: GraphNode, direction: THREE.Vector3, axes: ScreenAxes, unit: number): number {
  const extent = node.meshes?.cardExtent?.();
  if (!extent) return node.read<number>('radius') ?? unit;
  return borderDistance(direction, axes.right, axes.up, extent.width / 2, extent.height / 2);
}

/** How far above the middle of the card of `source` the row of the key leading to `target` stands, if it lists one. */
function keyRow(source: GraphNode, target: GraphNode): number | null {
  const key = keyTowards(decodeKeys(source.read<string>(KEY_TARGETS)), target.id);
  const column = key?.columns[0];
  return column === undefined ? null : (source.meshes?.rowOffset?.(column) ?? null);
}

const toward = new THREE.Vector3();
const middle = new THREE.Vector3();
const back = new THREE.Vector3();

/**
 * Where a link leaves its source and reaches its target, on the borders of what they are drawn as. A link made by a
 * key of a table starts from the row of that key, on the side of the card facing the table it leads to.
 */
export function linkSpan(source: GraphNode, target: GraphNode, axes: ScreenAxes, unit: number, from: THREE.Vector3, to: THREE.Vector3): void {
  middleOf(source, from);
  middleOf(target, to);
  const row = keyRow(source, target);
  const extent = row === null ? null : source.meshes?.cardExtent?.();
  if (row !== null && extent) {
    const side = Math.sign(toward.subVectors(to, from).dot(axes.right)) || 1;
    from.addScaledVector(axes.up, row).addScaledVector(axes.right, (side * extent.width) / 2);
  } else {
    toward.subVectors(to, from).normalize();
    from.addScaledVector(toward, reachOf(source, toward, axes, unit));
  }
  toward.subVectors(middleOf(target, middle), from).normalize();
  to.addScaledVector(toward, -reachOf(target, back.copy(toward).negate(), axes, unit));
}
