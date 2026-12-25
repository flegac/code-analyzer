import type { MetricName } from './metrics/node-metrics';
import { NODE_KINDS } from './graph/code-graph';
import type { SystemsBy } from './projects/sphere-systems';
import { DEFAULT_TYPES, type TypesConfig } from './render/node-style';

export type SphereColors = 'clusters' | 'white' | 'levels';

export interface LinkStyle {
  isVisible: boolean;
  color: string;
}

export interface VisualConfig {
  /** Color, shape and size of the nodes by type of code object. */
  types: TypesConfig;
  mesh: {
    isVisible: boolean;
    scaling: number;
    size: string | null;
    color: string | null;
  };
  text: {
    isVisible: boolean;
    scaling: number;
    showModule: boolean;
    showClass: boolean;
    padding: number;
    fontSize: number;
    fontFamily: string;
    textColor: string;
    textOffsetY: number;
    /** Hide the labels that would overlap others, keeping the most important. */
    declutter: boolean;
    /** Name the crowded areas with one label (their package, or their main names). */
    areaLabels: boolean;
    /** Room left around labels. */
    labelSpacing: number;
  };
  links: {
    opacity: number;
    metrics: MetricName;
    /** Arrows between clusters: the uses of one by the other, those that carry a substantial share only (those of a picked cluster too). */
    betweenClusters: boolean;
    /** Share of the exchanges of a cluster an arrow must carry to be drawn (the arrows of a picked cluster always are). */
    betweenMinShare: number;
    /** The links between nodes of two different clusters, drawn one by one, rather than only summed in arrows. */
    interCluster: boolean;
    /** The arrows to and from the cluster of the shared utilities. */
    utilityArrows: boolean;
    width: number;
    /** Thicker links where the code uses the target more often. */
    widthByCount: boolean;
    colorLow: string;
    colorHigh: string;
    relation: LinkStyle;
    hierarchy: LinkStyle;
    /** Whether the links between two sub-projects (a call from the web app to the crate...) are drawn: they have the colour of their kind like any other. */
    crossProject: { isVisible: boolean };
    /**
     * How the links are drawn (see `CurveStyle`): curved by default, by the tension of the handles, the turn at the
     * ends, the most a link bends out of the way of the cards, the room kept around them, and whether it may bend in
     * an S; or straight from card to card, or right-angled along the horizontal and vertical lines of the screen.
     */
    curve: { straight: boolean; orthogonal: boolean; tension: number; pull: number; detour: number; clearance: number; twists: boolean; bundle?: number };
  };
  /** How the tests are drawn: whatever their kind, in this colour (shaded by kind), so that they are never taken for the code. */
  tests: { color: string };
}

export const DEFAULT_VISUAL_CONFIG: VisualConfig = {
  types: DEFAULT_TYPES,
  mesh: { isVisible: true, scaling: 0.5, size: null, color: null },
  text: {
    isVisible: true,
    scaling: 1,
    showModule: true,
    showClass: true,
    padding: 2,
    fontSize: 64,
    fontFamily: 'Arial',
    textColor: 'white',
    textOffsetY: 20,
    declutter: true,
    areaLabels: true,
    labelSpacing: 1,
  },
  links: {
    opacity: 0.35,
    metrics: 'centrality',
    betweenClusters: true,
    betweenMinShare: 0.2,
    interCluster: false,
    utilityArrows: false,
    width: 2,
    widthByCount: false,
    colorLow: '#00ff00',
    colorHigh: '#ff0000',
    relation: { isVisible: true, color: '#ff0000' },
    hierarchy: { isVisible: true, color: '#ffffff' },
    crossProject: { isVisible: true },
    curve: { straight: false, orthogonal: false, tension: 0.3, pull: 0.35, detour: 0.6, clearance: 0.6, twists: false, bundle: 8 },
  },
  tests: { color: '#b388ff' },
};

/** How the graph is laid out: free force simulation, or one of the hierarchical (DAG) layouts. */
export type LayoutAlgorithm = 'force' | 'tree-down' | 'tree-up' | 'tree-right' | 'tree-left' | 'radial' | 'layers' | 'structure' | 'tables' | 'vault' | 'architecture' | 'interface';

/** Whether a layout puts every node in one plane: the cards of a data model, as they are or as a Data Vault. */
/** The layouts drawn apart from the scene. */
export const drawingOf = (layout: LayoutAlgorithm): 'architecture' | 'interface' | null => (layout === 'architecture' || layout === 'interface' ? layout : null);

export const isFlatLayout = (layout: LayoutAlgorithm): boolean => layout === 'tables' || layout === 'vault';

export type DagMode = 'td' | 'bu' | 'lr' | 'rl' | 'radialout' | 'zout';

export const LAYOUT_OPTIONS: readonly { value: LayoutAlgorithm; label: string; dagMode: DagMode | null }[] = [
  { value: 'force', label: 'Force-directed', dagMode: null },
  { value: 'tree-down', label: 'Tree, top-down', dagMode: 'td' },
  { value: 'tree-up', label: 'Tree, bottom-up', dagMode: 'bu' },
  { value: 'tree-right', label: 'Tree, left to right', dagMode: 'lr' },
  { value: 'tree-left', label: 'Tree, right to left', dagMode: 'rl' },
  { value: 'radial', label: 'Radial tree', dagMode: 'radialout' },
  { value: 'layers', label: 'Layers in depth', dagMode: 'zout' },
  { value: 'structure', label: 'Tree of the folders and files (3D, or a plane in 2D)', dagMode: null },
  { value: 'tables', label: 'Tables in a plane, a box per group of tables (data models)', dagMode: null },
  { value: 'architecture', label: 'Folders as boxes in layers, imports added up (a drawing of its own)', dagMode: null },
  { value: 'interface', label: 'What a folder offers and needs (a drawing of its own)', dagMode: null },
  { value: 'vault', label: 'Data Vault in a plane, each hub and link amid its satellites (data models)', dagMode: null },
];

export interface PhysicsConfig {
  isActive: boolean;
  /** Draw the clusters as spheres around their nodes, which can then be picked. */
  showClusters: boolean;
  /** Write the name of each cluster over it, always readable. */
  showClusterNames: boolean;
  /** Fewest nodes inside a group for it to count as a cluster. */
  clusterMinSize: number;
  layout: LayoutAlgorithm;
  /** Distance between the levels of a hierarchical layout. */
  levelDistance: number;
  friction: number;
  constraints: {
    planar: boolean;
    spherical: boolean;
    sphericalDepth: number;
    /** What gets spheres of its own: the whole graph, each sub-project (a crate, a web app...) side by side, or each cluster on a global sphere. `hierarchy`: the clusters of the hierarchy nested like a solar system. `auto`: the hierarchy. */
    systems: SystemsBy;
    /** Draw the spheres, to see which one each node is kept on. */
    showSpheres: boolean;
    /** How the spheres are coloured: one colour per cluster, all white, or by how deep the cluster is nested. */
    sphereColors: SphereColors;
    /** Room left between the clusters, as a multiple of the tightest one: more makes the drawing airier. */
    clusterSpacing: number;
    /** Room around the nodes inside a cluster, as a multiple of the tightest one. */
    nodeSpacing: number;
    /**
     * The step of the grid, in node radii. Kept as a setting for the layouts that use one; the Data Vault view groups the
     * linked tables into components and gives each its own band across the layers instead of following a grid.
     */
    grid: number;
    /** The centres of the clusters are kept in one plane (the clusters stay 3D spheres). */
    flatClusters: boolean;
    /** Clusters and project boxes set apart from `flatClusters`, by key (see `projectFlatKey`). */
    flatOverrides: Record<string, boolean>;
    /** A graph of several sub-projects is laid out one block per sub-project, in layers worked out from their links. */
    projectBlocks: boolean;
    /** The project blocks are set apart by language, as nothing but the file system links the languages. */
    languageSilos: boolean;
    /** Each cluster of a data model is laid out on its own, the cluster regions set down without overlapping. */
    clustersApart: boolean;
    /** The attribute naming the sub-cluster of a node: the clusters then hold spheres of their own (none: no sub-clusters). */
    subAttribute: string | null;
    /** Every cluster has the same orientation: the API on top, the operations under it, the data at the bottom. */
    orient: boolean;
    /** Concentric sphere (1 = innermost) each kind of node is kept on; 0 shares the kind among all the spheres. */
    layerOf: Record<string, number>;
  };
  repulsionFactor: number;
  attractionFactor: number;
  link: {
    relationStrengthFactor: number;
  };
}

/** No kind bound to a sphere: nodes are shared among the spheres by connectivity. */
export function freeLayers(): Record<string, number> {
  return Object.fromEntries(NODE_KINDS.map((kind) => [kind, 0]));
}

export const DEFAULT_PHYSICS_CONFIG: PhysicsConfig = {
  isActive: true,
  showClusters: false,
  showClusterNames: true,
  clusterMinSize: 10,
  layout: 'force',
  levelDistance: 120,
  friction: 0.25,
  constraints: { planar: false, spherical: true, sphericalDepth: 1, systems: 'auto', showSpheres: true, sphereColors: 'white', clusterSpacing: 6, nodeSpacing: 1, grid: 0, flatClusters: false, flatOverrides: {}, projectBlocks: true, languageSilos: true, clustersApart: false, subAttribute: null, orient: false, layerOf: freeLayers() },
  repulsionFactor: 0.5,
  attractionFactor: 0.5,
  link: { relationStrengthFactor: 0.1 },
};
