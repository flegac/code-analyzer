/** Laying out a graph of several sub-projects as blocks. */

import { Point } from '../cluster/cluster-bounds';
import { isFlat, projectFlatKey } from '../cluster/flat-clusters';
import { ProjectBlock } from '../cluster/project-block';
import { CodeGraph } from '../graph/code-graph';
import { blockLabel, BlockSize, captionPieces, languagesOf, layoutCaption, projectsOfNodes, blocksOfFolders } from '../projects/project-blocks';
import { outerRadius, SphereSystem } from '../projects/sphere-systems';
import { splitTests } from '../graph/test-nodes';
import { arrangeParts, LANGUAGE_GAP_FACTOR } from './arrange-parts';
import { addTests } from './place-tests';
import { placeTreeGraph } from './place-tree';
import { middles, placeWhole } from './place-whole';
import { Placement, PlacementOptions } from './placement';
import { cardSize, cardsExtent, placeClusterGrid, placeTables, separateClusterBoxes } from './place-tables';
import { placeTableClusters, placeVault, vaultExtent, vaultGrid } from './place-vault';
import type { UntangledLink } from './untangle';
import { uncross } from './uncross';
import { VAULT_LAYER_ATTRIBUTE, layerRank } from '../graph/vault';
import type { BlockArrangement } from '../projects/project-arrange';

/** Room kept around the nodes of a block for its frame, in node radii. */
export const FRAME_MARGIN = 4;

/** Share of the size of a block added all around it. */
export const FRAME_GROWTH = 0.1;

/** The room between blocks is at least this share of their mean side: arrows need room to be read between big blocks. */
export const BLOCK_GAP_SHARE = 0.15;

/** The least side of a block, as a share of the side of the biggest one: a small project stays readable. */
export const MIN_BLOCK_SHARE = 0.4;

/** The box holding the nodes, the spheres and the clusters of a placement. */
export function extentOf(placement: Placement): { min: Point; max: Point } {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  const include = (at: Point, reach: number): void => {
    for (const axis of ['x', 'y', 'z'] as const) {
      min[axis] = Math.min(min[axis], at[axis] - reach);
      max[axis] = Math.max(max[axis], at[axis] + reach);
    }
  };
  for (const at of placement.positions.values()) include(at, 0);
  for (const system of placement.systems) include(system.center, outerRadius(system));
  for (const cluster of placement.solarClusters) include(cluster.center, cluster.radius);
  return { min, max };
}

export const shifted = (at: Point, by: Point): Point => ({ x: at.x + by.x, y: at.y + by.y, z: at.z + by.z });

/**
 * Lays a graph out on spheres. A graph of several sub-projects gets each laid out on its own, as if it were the only
 * one, in a block; the blocks then stand in layers worked out from the links between them. Any other graph is laid out
 * as a whole. The tables of a Data Vault stand in a box per layer of its architecture, in a row in the order the data
 * flows through them.
 */
export function placeWithoutTests(graph: CodeGraph, options: PlacementOptions): Placement {
  // the groups of tables of a database are spheres, not boxes; the types of code keep the boxes of their languages
  const dataTables = options.tables === true && options.vault !== true;
  const codeProjects = dataTables && projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name)).size >= 2;
  if (dataTables && (!codeProjects || options.clustersApart)) {
    // one region for all the clusters: project blocks would stretch it into a wide strip
    return options.clustersApart && options.groupAttribute ? placeClusterGrid(graph, options) : placeTableClusters(graph, options);
  }
  const vault = options.vault === true;
  // every layer of a vault takes the same grid step, wide enough for the widest card of them all, so the layers line up alike
  const vaultCell = vault ? vaultGrid(graph.nodes, options.unit, options.grid ?? 0) : 0;
  // the tables of a data model are cards in a plane, framed tight
  const cards = options.tables === true || vault;
  const projectOf = vault
    ? groupsOfNodes(graph, VAULT_LAYER_ATTRIBUTE)
    : codeProjects
      ? projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name))
      : options.tables
        ? groupsOfNodes(graph, options.groupAttribute)
        : options.projectBlocks === false
          ? new Map<string, string>()
          : projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name));
  const known = new Map(cards ? [] : (options.projects ?? []));
  const projects = projectOf.size === 0 ? [] : [...new Set([...projectOf.values(), ...known.keys()])].sort(vault ? (a, b) => layerRank(a) - layerRank(b) || a.localeCompare(b) : undefined);
  // a data model that wants its clusters apart lays each one out on its own, the circles packed without overlap
  const apart = options.clustersApart === true;
  const inner = vault ? placeVault : options.tables ? (apart ? placeClusterGrid : placeTables) : options.tree ? placeTreeGraph : placeWhole;
  if (projects.length < 2) {
    const placement = inner(graph, options);
    if (apart && options.groupAttribute) placement.positions = separateClusterBoxes(graph.nodes, placement.positions, options.unit, options.groupAttribute, options.gap);
    return placement;
  }

  const measured = projects.map((project) => {
    const nodes = graph.nodes.filter((node) => projectOf.get(node.id) === project);
    const ids = new Set(nodes.map((node) => node.id));
    const part: CodeGraph = { ...graph, nodes, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
    const partOptions = { ...options, ...(vault ? { grid: vaultCell } : {}), flat: isFlat(options.flatOverrides, projectFlatKey(project), options.flat ?? false) };
    // the layers stand in a row: a link to another layer leaves its box on the side of that layer
    const beyond = (): UntangledLink[] => {
      const rank = projects.indexOf(project);
      const wayTo = (id: string) => Math.sign(projects.indexOf(projectOf.get(id) ?? '') - rank);
      return graph.edges.flatMap((edge) => {
        const [from, to] = [ids.has(edge.source), ids.has(edge.target)];
        const away = from && !to ? wayTo(edge.target) : to && !from ? wayTo(edge.source) : 0;
        return away === 0 ? [] : [{ source: edge.source, target: edge.target, weight: edge.count ?? 1, away }];
      });
    };
    const placement = vault ? placeVault(part, partOptions, beyond()) : inner(part, partOptions);
    if (apart && options.groupAttribute) placement.positions = separateClusterBoxes(nodes, placement.positions, options.unit, options.groupAttribute, options.gap);
    // a project the view shows nothing of keeps a block, empty
    const { min, max } = nodes.length === 0 ? { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } } : vault
          ? vaultExtent(nodes, placement.positions, options.unit, options.groupAttribute)
          : options.tables
            ? apart
              ? vaultExtent(nodes, placement.positions, options.unit, options.groupAttribute)
              : cardsExtent(nodes, placement.positions, options.unit)
            : extentOf(placement);
    // the spheres seen in perspective reach past the plane of the frame: the room grows with the block
    const margin = FRAME_MARGIN * options.unit + (cards ? 0 : FRAME_GROWTH * Math.max(max.x - min.x, max.y - min.y));
    return { project, nodes, placement, min, max, margin };
  });
  // the layers of a Data Vault all take the height of the tallest one: only their widths say how wide a small one must be
  const biggest = Math.max(...measured.map(({ min, max, margin }) => (vault ? max.x - min.x : Math.max(max.x - min.x, max.y - min.y)) + 2 * margin));
  // a small project keeps a share of the biggest one's room, and its name is as big as theirs
  const floor = MIN_BLOCK_SHARE * biggest;
  const parts = measured.map((part) => {
    const { project, nodes, min, max, margin } = part;
    // the caption has a band of its own: a small project is not smaller than its name
    const label = blockLabel(project);
    const shownLanguages = languagesOf(graph, projectOf, project);
    const languages = shownLanguages.length > 0 ? shownLanguages : [...(known.get(project) ?? [])];
    // a project the view shows nothing of is folded: its title, over an empty box
    const content = nodes.length === 0 ? { width: 0, height: 0 } : { width: Math.max(max.x - min.x + 2 * margin, floor), height: Math.max(max.y - min.y + 2 * margin, floor) };
    // in silos the box of the language says it: the title of a project does not. Cards can cover a huge area, but
    // their captions stay the size of a node like everywhere else, instead of growing with the whole box
    const caption = codeProjects
      ? layoutCaption(captionPieces(label, nodes.length), { width: 20 * options.unit, height: 20 * options.unit }, options.unit)
      : layoutCaption(captionPieces(label, nodes.length), content, options.unit, biggest);
    return { ...part, label, languages, caption, content };
  });

  const sizeOf = ({ content, caption }: (typeof parts)[number]): { width: number; height: number } => ({
    width: Math.max(content.width, caption.width),
    height: content.height + caption.band,
  });
  const sizes: BlockSize[] = parts.map((part) => ({ id: part.project, ...sizeOf(part) }));
  // the layers of the data flow stand side by side, every box as tall as the tallest one so their edges line up; the
  // annexes (`Other`: mappings and the like) stand under them all, as a band across the whole row
  const annex = vault ? (sizes.some((size) => size.id === 'Other') ? 'Other' : null) : null;
  const flown = annex === null ? sizes : sizes.filter((size) => size.id !== annex);
  const rowHeight = vault ? Math.max(0, ...flown.map((size) => size.height)) : null;
  const frame = 2 * FRAME_MARGIN * options.unit;
  const meanSide = sizes.reduce((sum, size) => sum + Math.max(size.width, size.height), 0) / sizes.length;
  const gap = Math.max(frame, BLOCK_GAP_SHARE * meanSide);
  const rowWidth = flown.reduce((sum, size) => sum + size.width, 0) + gap * Math.max(0, flown.length - 1);
  const frameSize = new Map(
    parts.map((part) => {
      const size = sizeOf(part);
      if (rowHeight === null) return [part.project, size] as const;
      if (part.project === annex) return [part.project, { width: Math.max(size.width, rowWidth), height: size.height }] as const;
      return [part.project, { width: size.width, height: rowHeight }] as const;
    }),
  );
  const frameSizes: BlockSize[] = parts.map((part) => ({ id: part.project, ...frameSize.get(part.project)! }));
  const languageOf = new Map(parts.map((part) => [part.project, part.languages[0] ?? ''] as const));
  const partOf = new Map(parts.map((part) => [part.project, part] as const));
  // where a node stands from the middle of its block, caption band included
  const inBlock = (id: string): Point | undefined => {
    const part = partOf.get(projectOf.get(id) ?? '');
    const at = part?.placement.positions.get(id);
    return part && at ? { x: at.x - (part.min.x + part.max.x) / 2, y: at.y - (part.min.y + part.max.y) / 2 - part.caption.band / 2, z: 0 } : undefined;
  };
  const { arrangement, languageBoxes } = vault
    ? { arrangement: vaultRows(frameSizes, gap, annex), languageBoxes: [] }
    : arrangeParts({ graph, projectOf, sizes, languageOf, silos: options.languageSilos === true && (!cards || codeProjects), inBlock, gap, boxGap: Math.max(LANGUAGE_GAP_FACTOR * frame, 2 * gap), unit: options.unit });
  const cleared = arrangement.centers;

  const offsets = new Map<string, Point>();
  const blocks: ProjectBlock[] = parts.map((part) => {
    const { project, nodes, min, max, margin, label, languages, caption } = part;
    const target = cleared.get(project)!;
    const middle = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
    // the rendering sits below the band of the caption
    offsets.set(project, { x: target.x - middle.x, y: target.y - caption.band / 2 - middle.y, z: -middle.z });
    return {
      id: project,
      label,
      languages,
      layer: arrangement.layers.get(project) ?? 0,
      center: target,
      ...frameSize.get(project)!,
      caption,
      // a plane of cards keeps no depth: the spheres of its clusters reach before and behind it as far as across
      depth: cards ? Math.max(frameSize.get(project)!.width, frameSize.get(project)!.height) : max.z - min.z + 2 * margin,
      nodeCount: nodes.length,
    };
  });

  const placementOf = new Map(parts.map((part) => [part.project, part.placement] as const));
  const folders = blocksOfFolders(projectOf);
  const systemMoves = new Map<SphereSystem, SphereSystem>();
  const systems = parts.flatMap(({ project, placement }) =>
    placement.systems.map((system) => {
      const moved = { ...system, center: shifted(system.center, offsets.get(project)!) };
      systemMoves.set(system, moved);
      return moved;
    }),
  );
  const solarClusters = parts.flatMap(({ project, placement }) => placement.solarClusters.map((cluster) => ({ ...cluster, center: shifted(cluster.center, offsets.get(project)!) })));
  const positions = new Map<string, Point>();
  for (const { project, placement } of parts) for (const [id, at] of placement.positions) positions.set(id, shifted(at, offsets.get(project)!));
  // also clear the regions of clusters that ended up in different blocks, side by side
  if (apart && options.groupAttribute) {
    const separated = separateClusterBoxes(graph.nodes, positions, options.unit, options.groupAttribute, options.gap);
    positions.clear();
    for (const [id, at] of separated) positions.set(id, at);
  }
  // the cards of the layers are set against one another: a link that leaves a layer aims at the card it leads to in the
  // other layer, so the clusters of each layer are swept to the height of what they are linked to
  if (vault) {
    // the cards may use the room a layer has spare, but not the margin kept around them: the box does not grow from
    // one opening to the next
    const margin = FRAME_MARGIN * options.unit;
    const boxes = new Map(
      blocks.map((block) => [block.id, { top: block.center.y + block.height / 2 - block.caption.band - margin, bottom: block.center.y - block.height / 2 + margin }] as const),
    );
    const cards = graph.nodes.flatMap((node) => {
      const at = positions.get(node.id);
      const block = projectOf.get(node.id);
      if (!at || !block) return [];
      const { width, height } = cardSize(node, options.unit);
      const cluster = node.attrs?.['cluster'];
      return [{ id: node.id, x: at.x, y: at.y, width, height, block, group: typeof cluster === 'string' ? cluster : node.id }];
    });
    const links = graph.edges.map((edge) => ({ source: edge.source, target: edge.target, weight: edge.count ?? 1 }));
    if (uncross(cards, links, boxes, undefined, vaultCell)) for (const card of cards) positions.get(card.id)!.y = card.y;
  }
  // a folder no block lays out is drawn at the middle of what it holds, between the blocks when they are several
  const centres = middles(positions);

  const owner = (id: string): { placement: Placement; offset: Point } | undefined => {
    const project = projectOf.get(id);
    const placement = project === undefined ? undefined : placementOf.get(project);
    return placement && project !== undefined ? { placement, offset: offsets.get(project)! } : undefined;
  };
  return {
    kind: parts.map(({ placement }) => placement.kind).find((kind) => kind !== 'whole') ?? 'whole',
    systems,
    solarClusters,
    blocks,
    languageBoxes,
    positions,
    systemOf: (id) => {
      const found = owner(id)?.placement.systemOf(id);
      return found ? (systemMoves.get(found) ?? found) : undefined;
    },
    blockOf: (id) => projectOf.get(id) ?? folders.get(id),
    positionOf: (id, closed = false) => {
      const found = owner(id);
      if (!found) return centres.get(id);
      // a card the layers were swept to set against one another stands where the sweep put it, its block's offset included
      const swept = closed ? undefined : positions.get(id);
      if (swept) return swept;
      const at = found.placement.positionOf(id, closed);
      return at && shifted(at, found.offset);
    },
  };
}

/** The blocks side by side from left to right in the order given, their middles on one line, `gap` apart. */
export function inRow(sizes: readonly BlockSize[], gap: number): BlockArrangement {
  const total = sizes.reduce((sum, size) => sum + size.width, 0) + gap * Math.max(0, sizes.length - 1);
  const tallest = Math.max(0, ...sizes.map((size) => size.height));
  const centers = new Map<string, Point>();
  let left = -total / 2;
  for (const size of sizes) {
    centers.set(size.id, { x: left + size.width / 2, y: 0, z: 0 });
    left += size.width + gap;
  }
  return { layers: new Map(sizes.map((size, index) => [size.id, index] as const)), centers, slack: new Map(sizes.map((size) => [size.id, (tallest - size.height) / 2] as const)) };
}

/** The layers of the flow side by side, their middles on one line; the annexes in a band under them all, across the row. */
export function vaultRows(sizes: readonly BlockSize[], gap: number, annex: string | null): BlockArrangement {
  const flown = annex === null ? sizes : sizes.filter((size) => size.id !== annex);
  const row = inRow(flown, gap);
  const other = annex === null ? undefined : sizes.find((size) => size.id === annex);
  if (!other) return row;
  const tallest = Math.max(0, ...flown.map((size) => size.height));
  const centers = new Map(row.centers);
  centers.set(other.id, { x: 0, y: -tallest / 2 - gap - other.height / 2, z: 0 });
  const layers = new Map(row.layers);
  layers.set(other.id, flown.length);
  return { layers, centers, slack: new Map(sizes.map((size) => [size.id, 0] as const)) };
}

/** The cluster of each node, by the attribute naming it, when the tables of a data model stand in boxes. */
function groupsOfNodes(graph: CodeGraph, attribute: string | null): Map<string, string> {
  const groups = new Map<string, string>();
  for (const node of graph.nodes) {
    const group = node.attrs?.[attribute ?? 'cluster'];
    if (typeof group === 'string') groups.set(node.id, group);
  }
  return groups;
}

/** The placement of a graph: the code on its own, then the tests set around what they use. */
export function placeGraph(graph: CodeGraph, options: PlacementOptions): Placement {
  const { rest, tests } = splitTests(graph);
  const base = placeWithoutTests(rest, options);
  return tests.length === 0 ? base : addTests(base, tests, graph.edges, options.unit);
}
