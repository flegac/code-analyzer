import type { SystemsBy } from '../../../views/model/visual-config';
import type { Point } from '../../clusters/operations/cluster-bounds';
import { type FlatOverrides } from '../../clusters/operations/flat-clusters';
import type { LanguageBox, ProjectBlock } from '../../clusters/operations/project-block';
import { type SolarCluster } from '../../clusters/spheres/solar-system';
import { type SphereSystem, type SystemsKind } from '../../clusters/spheres/sphere-systems';

export interface PlacementOptions {
  systems: SystemsBy;
  /** Number of concentric spheres of a system. */
  depth: number;
  /** Radius of a node. */
  unit: number;
  /** Room between two spheres. */
  gap: number;
  /** Room around the nodes inside a cluster, as a multiple of the tightest one. */
  spacing?: number;
  /** The centres of the clusters are kept in one plane. */
  flat?: boolean;
  /** Clusters and project boxes (by `projectFlatKey`) that are, or are not, kept in a plane whatever `flat` says. */
  flatOverrides?: FlatOverrides;
  /** A part with fewer nodes than this is not a cluster. */
  minSize: number;
  /** The sphere (1 = innermost) each kind of object is bound to, 0 for none. */
  layerOf: Readonly<Record<string, number>>;
  /** The attribute naming the cluster of a node when the clusters are the communities of the relations. */
  groupAttribute: string | null;
  /** The attribute naming the sub-cluster of a node, when the clusters hold sub-clusters. */
  subgroupAttribute?: string | null;
  /** Each sub-project is laid out on its own in a block, the blocks standing in layers (default: yes). */
  projectBlocks?: boolean;
  /** The blocks are kept apart by language (the links between languages do not bring them together), side by side. */
  languageSilos?: boolean;
  /** Each cluster of a data model is laid out on its own, the cluster regions set down without overlapping. */
  clustersApart?: boolean;
  /** The nodes hang from the top as a tree (`cone` in space, `layer` in a plane) instead of standing on spheres. */
  tree?: 'cone' | 'layer';
  /** The tables of a data model in a plane, each cluster of tables in a box of its own (see `placeTables`). */
  tables?: boolean;
  /** The tables of a Data Vault in a plane, each hub and link amid its satellites in a circle, the circles apart (see `placeVault`). */
  vault?: boolean;
  /**
   * The step of the grid the cards and the circles of a Data Vault are put on, in scene units (0 or none: no grid):
   * the cards of a layer line up in columns and rows, and the clusters move by whole steps of it.
   */
  grid?: number;
  /** Every cluster is given the same orientation: the API on top, the operations under it, the data at the bottom. */
  orient?: boolean;
  /** Every project of the code base with its languages, also those the view shows nothing of: they keep their block. */
  projects?: readonly (readonly [string, readonly string[]])[];
  /**
   * Where the nodes stood in a placement worked out before (kept from an earlier session): the clusters of tables
   * that are still the same are taken back from there, and improved further. Not part of what the placement is
   * keyed by.
   */
  seed?: ReadonlyMap<string, Point>;
}

/** Where every node of a graph stands, worked out from the graph alone: the same graph always gets the same places. */
export interface Placement {
  kind: SystemsKind;
  systems: readonly SphereSystem[];
  /** The nested spheres of the hierarchy, outermost first; none unless the clusters are the folders, files and classes. */
  solarClusters: readonly SolarCluster[];
  /** The sub-projects, each laid out on its own, when the graph has more than one; none otherwise. */
  blocks: readonly ProjectBlock[];
  /** The box of each language around its blocks, when the languages stand in silos. */
  languageBoxes: readonly LanguageBox[];
  positions: ReadonlyMap<string, Point>;
  /** The system a node lives in. */
  systemOf(id: string): SphereSystem | undefined;
  /**
   * The block (sub-project) a node is laid out in; for a folder that holds nodes of several blocks, null; undefined
   * when the graph is not cut into blocks.
   */
  blockOf(id: string): string | null | undefined;
  /**
   * Where to draw `id`. A part of the hierarchy that stands for what is inside it (a folder, a file or a class shown
   * closed) is drawn at the middle of its content; any other node at its own place.
   */
  positionOf(id: string, closed?: boolean): Point | undefined;
}

export { placeGraph } from './place-projects';
