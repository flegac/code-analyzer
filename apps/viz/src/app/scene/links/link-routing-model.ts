import * as THREE from 'three';
import type { GraphNode } from '../../graph/model/graph-node';
import { type OrthoShape } from './link-orthogonal';
import type { EndSlots } from './link-slots';
import { type LayerBox } from './link-areas';
import type { Crossing } from './link-exits';
import type { Gather } from './link-gather-model';
import type { GatheredWay } from './link-gathered-way';

/** What the routers of the links share. */

/**
 * How far aside a link is bent, and in an S, each eased towards where the last routing wants it, or how a right-angled
 * link runs between its ends (see `OrthoShape`), which follows the cards as they move.
 */
export interface Route {
  bend: number;
  target: number;
  twist?: number;
  twistTarget?: number;
  /** How a right-angled link runs: straight, an elbow, or round a middle line (see `linkShapes`). */
  shape?: OrthoShape | null;
  /** The points of a right-angled link in the scene, as last routed: kept while the view turns, until the cards move. */
  points?: THREE.Vector3[];
  /** Where its ends stand on their sides when several links share one. */
  slots?: EndSlots;
  /**
   * The way it bends (`bend`, `twist`), in the scene: to the left of its way on the screen when it was routed, held
   * since, so that a curve between plain nodes stands still in space whatever the view.
   */
  side?: THREE.Vector3;
  /** The way of a gathered link (see `Gather`), in the scene: drawn as it is, in every style, its trunk once per group. */
  gathered?: GatheredWay;
}

export interface RoutedEnds {
  source: GraphNode;
  target: GraphNode;
  /** What relation the link is: only links of the same kind, going the same way, may share a path. */
  relation?: string;
  /** Whether the link is read from its target to its source (a Data Vault's arrows): only links read the same way share a path. */
  flip?: boolean;
  /** The route carrying the places this link takes on the sides of its cards. */
  route?: Route;
  /** A link from a layer of a Data Vault to a table under it, which gathers with the others of its layer to that table. */
  gather?: Gather;
  /** Whether the link meets the others reaching its target when they come close, to run on as one line (see `bundleLinks`). */
  bundle?: boolean;
  /** A link from a layer of a Data Vault to another: it leaves its layer and comes into the other across their borders (see `exitPaths`). */
  crossing?: Crossing;
  /** The box both ends of the link stand in (a layer, a schema): the link keeps in it. */
  box?: LayerBox;
}

/** Beyond this many links routing costs too much: they are drawn as straight as they can be, overlaps and all. */
export const MAX_ROUTED = 4000;

/** How far, in stubs, the room for a detour reaches past the two cards it joins. */
export const DETOUR_ROOM = 12;

/** A link leaving the box both its ends stand in costs as much as crossing this many cards. */
export const OUTSIDE_COST = 6;

/** A card as the screen shows it: a rectangle along the axes of the screen. */
export interface Box {
  node: GraphNode;
  x: number;
  y: number;
  halfWidth: number;
  halfHeight: number;
  /** How deep it stands across the screen, and how far it reaches that way: a link passing well in front of it, or behind, does not cross it. */
  depth?: number;
  deep?: number;
}

export const point = new THREE.Vector3();
