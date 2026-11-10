/** Laying out a graph of several sub-projects as blocks. */

import { Point } from '../cluster/cluster-bounds';
import { isFlat, projectFlatKey } from '../cluster/flat-clusters';
import { ProjectBlock } from '../cluster/project-block';
import { CodeGraph } from '../graph/code-graph';
import { arrangeBlocks, blockLabel, BlockSize, captionPieces, languagesOf, layoutCaption, projectsOfNodes, projectUses } from '../projects/project-blocks';
import { outerRadius, SphereSystem } from '../projects/sphere-systems';
import { languageBoxes } from './language-boxes';
import { ClearanceLink, clearLinks } from './link-clearance';
import { placeTreeGraph } from './place-tree';
import { placeWhole } from './place-whole';
import { Placement, PlacementOptions } from './placement';

/** Room kept around the nodes of a block for its frame, in node radii. */
export const FRAME_MARGIN = 4;

/** Share of the size of a block added all around it. */
export const FRAME_GROWTH = 0.1;

/** The least side of a block, as a share of the side of the biggest one: a small project stays readable. */
export const MIN_BLOCK_SHARE = 0.4;

/** Moving blocks aside from the links may enlarge the drawing by this much, or as far as it stays this many times wider than high (or the reverse). */
export const MAX_CLEARANCE_GROWTH = 1.15;

export const MAX_ASPECT = 2;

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
 * as a whole.
 */
export function placeGraph(graph: CodeGraph, options: PlacementOptions): Placement {
  const projectOf = options.projectBlocks === false ? new Map<string, string>() : projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name));
  const known = new Map(options.projects ?? []);
  const projects = projectOf.size === 0 ? [] : [...new Set([...projectOf.values(), ...known.keys()])].sort();
  const inner = options.tree ? placeTreeGraph : placeWhole;
  if (projects.length < 2) return inner(graph, options);

  const measured = projects.map((project) => {
    const nodes = graph.nodes.filter((node) => projectOf.get(node.id) === project);
    const ids = new Set(nodes.map((node) => node.id));
    const part: CodeGraph = { ...graph, nodes, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
    const placement = inner(part, { ...options, flat: isFlat(options.flatOverrides, projectFlatKey(project), options.flat ?? false) });
    // a project the view shows nothing of keeps a block, empty
    const { min, max } = nodes.length === 0 ? { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } } : extentOf(placement);
    // the spheres seen in perspective reach past the plane of the frame: the room grows with the block
    const margin = FRAME_MARGIN * options.unit + FRAME_GROWTH * Math.max(max.x - min.x, max.y - min.y);
    return { project, nodes, placement, min, max, margin };
  });
  const biggest = Math.max(...measured.map(({ min, max, margin }) => Math.max(max.x - min.x, max.y - min.y) + 2 * margin));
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
    // in silos the box of the language says it: the title of a project does not
    const caption = layoutCaption(captionPieces(label, nodes.length), content, options.unit, biggest);
    return { ...part, label, languages, caption, content };
  });

  const sizeOf = ({ content, caption }: (typeof parts)[number]): { width: number; height: number } => ({
    width: Math.max(content.width, caption.width),
    height: content.height + caption.band,
  });
  const sizes: BlockSize[] = parts.map((part) => ({ id: part.project, ...sizeOf(part) }));
  const gap = 2 * FRAME_MARGIN * options.unit;
  const silos = options.languageSilos ? new Map(parts.map((part) => [part.project, part.languages[0] ?? ''] as const)) : undefined;
  const linked = new Set<string>();
  for (const edge of graph.edges) for (const id of [edge.source, edge.target]) linked.add(projectOf.get(id) ?? '');
  const idle = new Set(parts.filter((part) => !linked.has(part.project)).map((part) => part.project));
  const languageOf = new Map(parts.map((part) => [part.project, part.languages[0] ?? ''] as const));
  const arrangement = arrangeBlocks(sizes, projectUses(graph, projectOf), gap, silos, { idle, languages: languageOf });
  const partOf = new Map(parts.map((part) => [part.project, part] as const));
  // where a node stands from the middle of its block, caption band included
  const inBlock = (id: string): Point | undefined => {
    const part = partOf.get(projectOf.get(id) ?? '');
    const at = part?.placement.positions.get(id);
    return part && at ? { x: at.x - (part.min.x + part.max.x) / 2, y: at.y - (part.min.y + part.max.y) / 2 - part.caption.band / 2, z: 0 } : undefined;
  };
  const crossings: ClearanceLink[] = [];
  for (const edge of graph.edges) {
    const from = projectOf.get(edge.source);
    const to = projectOf.get(edge.target);
    const sourceOffset = inBlock(edge.source);
    const targetOffset = inBlock(edge.target);
    if (edge.kind !== 'contains' && from !== undefined && to !== undefined && from !== to && sourceOffset && targetOffset) {
      crossings.push({ source: from, target: to, sourceOffset, targetOffset });
    }
  }
  // links run beside the blocks, not through them
  const moved = clearLinks(
    sizes.map((size) => ({ ...size, center: arrangement.centers.get(size.id)!, room: arrangement.slack.get(size.id) })),
    crossings,
    { clearance: gap / 4, gap },
  );
  // a compact drawing comes before clear links: when the moves widen it too much they are given up
  const reach = (centers: ReadonlyMap<string, Point>): { width: number; height: number } => {
    const edges = sizes.map((size) => ({ left: centers.get(size.id)!.x - size.width / 2, right: centers.get(size.id)!.x + size.width / 2, bottom: centers.get(size.id)!.y - size.height / 2, top: centers.get(size.id)!.y + size.height / 2 }));
    return { width: Math.max(...edges.map((e) => e.right)) - Math.min(...edges.map((e) => e.left)), height: Math.max(...edges.map((e) => e.top)) - Math.min(...edges.map((e) => e.bottom)) };
  };
  const before = reach(arrangement.centers);
  const after = reach(moved);
  const proportionate = after.width <= Math.max(before.width * MAX_CLEARANCE_GROWTH, after.height * MAX_ASPECT) && after.height <= Math.max(before.height * MAX_CLEARANCE_GROWTH, after.width * MAX_ASPECT);
  const cleared = proportionate ? moved : arrangement.centers;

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
      ...sizeOf(part),
      caption,
      depth: max.z - min.z + 2 * margin,
      nodeCount: nodes.length,
    };
  });

  const placementOf = new Map(parts.map((part) => [part.project, part.placement] as const));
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
    languageBoxes: silos ? languageBoxes(new Map(blocks.map((block) => [block.id, block])), languageOf, gap, options.unit) : [],
    positions,
    systemOf: (id) => {
      const found = owner(id)?.placement.systemOf(id);
      return found ? (systemMoves.get(found) ?? found) : undefined;
    },
    positionOf: (id, closed = false) => {
      const found = owner(id);
      const at = found?.placement.positionOf(id, closed);
      return at && found ? shifted(at, found.offset) : undefined;
    },
  };
}
