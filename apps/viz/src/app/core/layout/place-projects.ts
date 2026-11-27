/** Laying out a graph of several sub-projects as blocks. */

import { Point } from '../cluster/cluster-bounds';
import { isFlat, projectFlatKey } from '../cluster/flat-clusters';
import { ProjectBlock } from '../cluster/project-block';
import { CodeGraph, type CodeNode } from '../graph/code-graph';
import { blockLabel, BlockSize, captionPieces, languagesOf, layoutCaption, projectsOfNodes, blocksOfFolders, vaultLayerCaption } from '../projects/project-blocks';
import { outerRadius, SphereSystem } from '../projects/sphere-systems';
import { splitTests } from '../graph/test-nodes';
import { arrangeParts, LANGUAGE_GAP_FACTOR } from './arrange-parts';
import { addTests } from './place-tests';
import { placeTreeGraph } from './place-tree';
import { middles, placeWhole } from './place-whole';
import { Placement, PlacementOptions } from './placement';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN, cardsExtent, placeClusterGrid, placeTables, separateClusterBoxes } from './place-tables';
import { placeTableClusters, placeVault, vaultExtent } from './place-vault';
import type { UntangledLink } from './untangle';
import { isAnnexBlock, isVaultCoreLayer, layerOfBlock, layerRank, vaultBuildRank } from '../graph/vault';
import { arrangeBoxes, linksCost, pushApart } from './arrange-boxes';
import { type Span, annexAims, annexSpans, layersUnder, packBands, vaultBlocksOf, wrapAnnex } from './vault-annex';
import { bandVaultLayers, nodesByZone, orderVaultBands, stackZones, vaultComponents } from './vault-components';
import { DATABASE, domainOf, isRelation } from '../graph/domain';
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
 * The schema each table of a database stands in, and each column with its table: the first level of the hierarchy of a
 * database, which a data model shows as a box round the tables of the schema. The schema node may be filtered out of
 * the graph, so the name is read from the parent of the table when the node is gone. Empty for a graph that is not a
 * database, or whose tables are not in schemas.
 */
export function schemasOf(graph: CodeGraph): Map<string, string> {
  const schemas = new Map<string, string>();
  if (domainOf(graph) !== DATABASE) return schemas;
  const byId = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const schemaOfTable = (table: CodeNode): string | undefined => {
    if (table.parent) return byId.get(table.parent)?.name ?? table.parent;
    return table.id.includes('::') ? table.id.slice(0, table.id.indexOf('::')) : undefined;
  };
  for (const node of graph.nodes) {
    let at: CodeNode | undefined = node;
    for (let depth = 0; at && !isRelation(at) && depth < 8; depth++) at = at.parent ? byId.get(at.parent) : undefined;
    const schema = at && isRelation(at) ? schemaOfTable(at) : undefined;
    if (schema) schemas.set(node.id, schema);
  }
  return schemas;
}

/**
 * A layer of a vault laid out one component at a time: the cards of a component then stay together, instead of being
 * spread among those of the others, and the bands that stack the components need no room for the interleaving.
 */
function placeByZone(part: CodeGraph, zones: ReadonlyMap<string, number>, options: Parameters<typeof placeVault>[1], beyond: readonly UntangledLink[]): Placement {
  const byZone = nodesByZone(part.nodes, zones);
  if (byZone.size < 2) return placeVault(part, options, beyond);
  const positions = new Map<string, Point>();
  let first: Placement | null = null;
  for (const nodes of byZone.values()) {
    const ids = new Set(nodes.map((node) => node.id));
    const sub: CodeGraph = { ...part, nodes, edges: part.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
    const placement = placeVault(sub, options, beyond.filter((link) => ids.has(link.source) || ids.has(link.target)));
    first ??= placement;
    for (const [id, at] of placement.positions) positions.set(id, at);
  }
  return { ...first!, positions, positionOf: (id) => positions.get(id) };
}

/**
 * Lays a graph out on spheres. A graph of several sub-projects gets each laid out on its own, as if it were the only
 * one, in a block; the blocks then stand in layers worked out from the links between them. Any other graph is laid out
 * as a whole. The tables of a Data Vault stand in a box per layer of its architecture, in a row in the order the data
 * flows through them.
 */
export function placeWithoutTests(
  graph: CodeGraph,
  options: PlacementOptions,
  /** Which way each box stands from each other one, for the tables of a data model to be laid out towards them. */
  towards?: ReadonlyMap<string, ReadonlyMap<string, Point>>,
  /** Where the boxes stood in the layout `towards` comes from: they keep those places, pushed apart as they need. */
  kept?: readonly ProjectBlock[],
): Placement {
  // the groups of tables of a database are spheres, not boxes; the types of code keep the boxes of their languages
  const dataTables = options.tables === true && options.vault !== true;
  const codeProjects = dataTables && projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name)).size >= 2;
  // the tables of a database in several schemas: a box per schema, the clusters of its tables inside
  const schemas = dataTables && !codeProjects ? schemasOf(graph) : new Map<string, string>();
  const schemaBlocks = new Set(schemas.values()).size >= 2;
  if (dataTables && !codeProjects && !schemaBlocks) {
    // a single project: its clusters packed in one region; several (the languages of a code base) keep a block each, below
    return options.clustersApart && options.groupAttribute ? placeClusterGrid(graph, options) : placeTableClusters(graph, options);
  }
  const vault = options.vault === true;
  // the tables of a data model are cards in a plane, framed tight
  const cards = options.tables === true || vault;
  // the layers of the vault, and a box of the annex per schema outside the vault
  const projectOf = vault
    ? vaultBlocksOf(graph, schemasOf(graph))
    : codeProjects
      ? projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name))
      : schemaBlocks
        ? schemas
      : options.tables
        ? groupsOfNodes(graph, options.groupAttribute)
        : options.projectBlocks === false
          ? new Map<string, string>()
          : projectsOfNodes(graph, (options.projects ?? []).map(([name]) => name));
  const known = new Map(cards ? [] : (options.projects ?? []));
  // build the heart of the vault first: the other layers then settle around it when the crossings are eased
  const projects = projectOf.size === 0 ? [] : [...new Set([...projectOf.values(), ...known.keys()])].sort(vault ? (a, b) => vaultBuildRank(layerOfBlock(a)) - vaultBuildRank(layerOfBlock(b)) || a.localeCompare(b) : undefined);
  const isAnnex = (project: string): boolean => vault && isAnnexBlock(project);
  // the schemas of a data model: their tables are laid out knowing where the other boxes stand, so that the links to
  // them leave the way clear. Where the boxes stand comes from a first layout, without that knowledge.
  if (schemaBlocks && !apartOf(options) && !options.seed && towards === undefined) {
    // the boxes are first moved for the links between them to be the shortest and cross the least; the tables are then
    // laid out towards the other boxes, which changes the sizes of the boxes: they keep their places, pushed apart as
    // their new sizes need, so that they stand the way the tables face
    const first = placeWithoutTests(graph, options, new Map());
    const moved = arrangeBoxes(first.blocks, graph.edges, (id) => first.positionOf(id), (id) => first.blockOf(id), 2 * FRAME_MARGIN * options.unit);
    // the tables turned towards the other boxes, or as they were, in the boxes moved: whichever draws the links better
    const turned = placeWithoutTests(graph, options, directionsBetween(moved), moved);
    const kept = placeWithoutTests(graph, options, new Map(), moved);
    const costOf = (placement: Placement): number => linksCost(placement.blocks, graph.edges, (id) => placement.positionOf(id), (id) => placement.blockOf(id));
    return costOf(turned) <= costOf(kept) ? turned : kept;
  }
  // a data model that wants its clusters apart lays each one out on its own, the circles packed without overlap
  const apart = options.clustersApart === true;
  const inner = vault ? placeVault : schemaBlocks ? (apart ? placeClusterGrid : placeTableClusters) : options.tables ? (apart ? placeClusterGrid : placeTables) : options.tree ? placeTreeGraph : placeWhole;
  if (projects.length < 2) {
    const placement = inner(graph, options);
    // a data model keeps a little room between the boxes drawn round its clusters and its loose cards
    if (options.tables === true && options.groupAttribute) placement.positions = separateClusterBoxes(graph.nodes, placement.positions, options.unit, options.groupAttribute, options.gap);
    return placement;
  }

  const zones = vault ? vaultComponents(graph) : null;
  const measured = projects.map((project) => {
    const nodes = graph.nodes.filter((node) => projectOf.get(node.id) === project);
    const ids = new Set(nodes.map((node) => node.id));
    const part: CodeGraph = { ...graph, nodes, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
    const partOptions = { ...options, flat: isFlat(options.flatOverrides, projectFlatKey(project), options.flat ?? false) };
    // the layers stand in a row: a link to another layer leaves its box on the side of that layer
    const beyond = (): UntangledLink[] => {
      // the way out follows the order the boxes are drawn in, not the order they were built in
      const wayTo = (id: string) => Math.sign(layerRank(layerOfBlock(projectOf.get(id) ?? '')) - layerRank(layerOfBlock(project)));
      return graph.edges.flatMap((edge) => {
        const [from, to] = [ids.has(edge.source), ids.has(edge.target)];
        const away = from && !to ? wayTo(edge.target) : to && !from ? wayTo(edge.source) : 0;
        return away === 0 ? [] : [{ source: edge.source, target: edge.target, weight: edge.count ?? 1, away }];
      });
    };
    // the links of a schema to the others, towards the box each other stands in
    const outward = (): UntangledLink[] => {
      const ways = towards?.get(project);
      if (!ways) return [];
      return graph.edges.flatMap((edge) => {
        const [from, to] = [ids.has(edge.source), ids.has(edge.target)];
        const toward = from && !to ? ways.get(projectOf.get(edge.target) ?? '') : to && !from ? ways.get(projectOf.get(edge.source) ?? '') : undefined;
        return toward ? [{ source: edge.source, target: edge.target, weight: edge.count ?? 1, toward }] : [];
      });
    };
    const placement = vault ? placeByZone(part, zones!, partOptions, beyond()) : schemaBlocks && !apart ? placeTableClusters(part, partOptions, outward()) : inner(part, partOptions);
    if (options.tables === true && options.groupAttribute) placement.positions = separateClusterBoxes(nodes, placement.positions, options.unit, options.groupAttribute, options.gap);
    // a project the view shows nothing of keeps a block, empty
    const { min, max } = nodes.length === 0 ? { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } } : vault
          ? vaultExtent(nodes, placement.positions, options.unit, options.groupAttribute)
          : options.tables
            ? cardsExtent(nodes, placement.positions, options.unit)
            : extentOf(placement);
    // the spheres seen in perspective reach past the plane of the frame: the room grows with the block
    const margin = FRAME_MARGIN * options.unit + (cards ? 0 : FRAME_GROWTH * Math.max(max.x - min.x, max.y - min.y));
    return { project, nodes, placement, min, max, margin };
  });
  // the structural tables of the vault form components: one horizontal band per component, the same in every layer
  // a little air between the bands: the links that cross them run side by side there
  const bandRoom = Math.max(1.5, 2 * CLUSTER_BOX_MARGIN) * options.unit;
  const attribute = options.groupAttribute ?? 'cluster';
  // only the heart of the vault (Raw, Business) is held to the bands; the other layers (Staging, Mart, the annex) stack
  // their components tight, each layer needing no more height than its own cards
  const bandHeight = vault && zones !== null
    ? bandVaultLayers(measured.filter((part) => isVaultCoreLayer(part.project)), zones, options.unit, attribute, bandRoom)
    : 0;
  const stackAll = (): void => {
    // the annex is laid in rows of its own once the layers it spans are known (see below)
    for (const part of measured) if (!isVaultCoreLayer(part.project) && !isAnnex(part.project) && part.nodes.length > 0) stackZones(part, zones!, options.unit, attribute, bandRoom);
  };
  if (vault && zones !== null) {
    stackAll();
    // within each band, the tables of the peripheral layers are set against the vault tables they link to, so their
    // links run as parallel strokes instead of crossing; the layers are then stacked again, as tight as the new order allows
    const placed = new Map<string, Point>();
    for (const part of measured) for (const [id, at] of part.placement.positions) placed.set(id, at);
    orderVaultBands(graph, placed, projectOf, zones, new Set(projects.filter(isAnnex)), options.unit, Math.max(options.gap, CLUSTER_BAND * options.unit));
    for (const part of measured) {
      const positions = new Map(part.placement.positions);
      for (const node of part.nodes) if (placed.has(node.id)) positions.set(node.id, placed.get(node.id)!);
      part.placement = { ...part.placement, positions, positionOf: (id) => positions.get(id) };
    }
    stackAll();
  }
  // the layers of a Data Vault all take the height of the tallest one: only their widths say how wide a small one must
  // be. The boxes of the annex take their width from the layers they span, never the other way round.
  const biggest = Math.max(...measured.filter((part) => !isAnnex(part.project)).map(({ min, max, margin }) => (vault ? max.x - min.x : Math.max(max.x - min.x, max.y - min.y)) + 2 * margin));
  // a small project keeps a share of the biggest one's room, and its name is as big as theirs
  const floor = MIN_BLOCK_SHARE * biggest;
  const describe = (part: (typeof measured)[number]) => {
    const { project, nodes, min, max, margin } = part;
    // the caption has a band of its own: a small project is not smaller than its name
    const label = blockLabel(project);
    const shownLanguages = languagesOf(graph, projectOf, project);
    const languages = shownLanguages.length > 0 ? shownLanguages : [...(known.get(project) ?? [])];
    // a project the view shows nothing of is folded: its title, over an empty box. A box of the annex is as wide as the
    // layers it spans and its links climb into them: only its own tables ask for room, never the share of the biggest
    // layer that keeps a small box from being tiny.
    // The box of a schema of a data model is as small as its tables allow: its title, in a band of its own, keeps it readable.
    const stacked = vault && !isVaultCoreLayer(project);
    const least = isAnnex(project) || schemaBlocks ? 0 : floor;
    const content = nodes.length === 0 ? { width: 0, height: 0 } : { width: Math.max(max.x - min.x + 2 * margin, least), height: Math.max(max.y - min.y + 2 * margin, stacked ? 2 * options.unit : schemaBlocks ? 0 : floor) };
    // in silos the box of the language says it: the title of a project does not. Cards can cover a huge area, but
    // their captions stay the size of a node like everywhere else, instead of growing with the whole box. Every vault
    // layer keeps one line at that size too, so all their title bands are as high and none wraps over its neighbours.
    const caption = vault
      ? vaultLayerCaption(label, nodes.length, content, options.unit)
      : codeProjects || schemaBlocks
        ? layoutCaption(captionPieces(label, nodes.length), { width: 20 * options.unit, height: 20 * options.unit }, options.unit)
        : layoutCaption(captionPieces(label, nodes.length), content, options.unit, biggest);
    // the layers of the flow are set against one common Y origin so their bands line up. A layer whose tables occupy
    // only part of the bands is moved from the middle of its own extent: its box must be tall enough to hold them all.
    const vertical = bandHeight > 0 && !stacked ? bandHeight / 2 : (min.y + max.y) / 2;
    const drift = bandHeight > 0 ? Math.abs(vertical - (min.y + max.y) / 2) : 0;
    return { ...part, label, languages, caption, content, vertical, drift };
  };
  type Described = ReturnType<typeof describe>;
  const sizeOf = ({ content, caption, drift }: Described): { width: number; height: number } => ({
    width: Math.max(content.width, caption.width),
    height: content.height + 2 * drift + caption.band,
  });
  // the layers of the data flow stand side by side, in the order the data flows (they were built heart first), every
  // box as tall as the tallest one so their edges line up
  const flown = measured.filter((part) => !isAnnex(part.project)).map(describe);
  if (vault) flown.sort((a, b) => layerRank(a.project) - layerRank(b.project) || a.project.localeCompare(b.project));
  const frame = 2 * FRAME_MARGIN * options.unit;
  const meanSide = (sizes: readonly { width: number; height: number }[]): number => sizes.reduce((sum, size) => sum + Math.max(size.width, size.height), 0) / Math.max(1, sizes.length);
  // the annex is left out of the room between the boxes, unless it is all there is
  const spaced = flown.length > 0 ? flown : measured.map(describe);
  const gap = Math.max(frame, BLOCK_GAP_SHARE * meanSide(spaced.map(sizeOf)));

  // each box of the annex spans the layers it is linked to (the whole row when it is linked to none); its tables are
  // laid in rows as wide as that, in the order of the tables they lead to, so that their links climb without crossing
  const annexes: { part: Described; span: Span | null; layers: number }[] = [];
  if (vault) {
    const row = inRow(flown.map((part) => ({ id: part.project, ...sizeOf(part) })), gap);
    const layerSpans = new Map(flown.map((part) => {
      const [x, { width }] = [row.centers.get(part.project)!.x, sizeOf(part)];
      return [part.project, { left: x - width / 2, right: x + width / 2 }] as const;
    }));
    const edges = [...layerSpans.values()];
    const whole: Span | null = edges.length === 0 ? null : { left: Math.min(...edges.map((span) => span.left)), right: Math.max(...edges.map((span) => span.right)) };
    const spanOf = annexSpans(graph, projectOf, layerSpans);
    const flownOf = new Map(flown.map((layer) => [layer.project, layer] as const));
    // where a table of a layer will be drawn along the row: the content of a layer is centred in its box
    const drawnX = (id: string): number | undefined => {
      const layer = flownOf.get(projectOf.get(id) ?? '');
      const at = layer?.placement.positions.get(id);
      return layer && at ? row.centers.get(layer.project)!.x + at.x - (layer.min.x + layer.max.x) / 2 : undefined;
    };
    for (const part of measured.filter((candidate) => isAnnex(candidate.project))) {
      const span = spanOf.get(part.project) ?? whole;
      if (part.nodes.length > 0) {
        const aims = annexAims(graph, new Set(part.nodes.map((node) => node.id)), drawnX);
        const width = span === null ? Infinity : span.right - span.left - 2 * part.margin;
        const positions = wrapAnnex(part.nodes, aims, width, options.unit, Math.max(options.gap, 2 * options.unit));
        part.placement = { ...part.placement, positions, positionOf: (id) => positions.get(id) };
        const extent = vaultExtent(part.nodes, positions, options.unit, attribute);
        [part.min, part.max] = [extent.min, extent.max];
      }
      annexes.push({ part: describe(part), span, layers: span === null ? 0 : layersUnder(span, layerSpans.values()) });
    }
  }
  const parts: Described[] = [...flown, ...annexes.map(({ part }) => part)];
  const flow = parts;
  const sizes: BlockSize[] = flow.map((part) => ({ id: part.project, ...sizeOf(part) }));
  const rowHeight = vault ? Math.max(0, ...flown.map((part) => sizeOf(part).height)) : null;
  const spanOfAnnex = new Map(annexes.map(({ part, span }) => [part.project, span] as const));
  const frameSize = new Map(
    parts.map((part) => {
      const size = sizeOf(part);
      if (rowHeight === null) return [part.project, size] as const;
      if (spanOfAnnex.has(part.project)) {
        const span = spanOfAnnex.get(part.project)!;
        return [part.project, { width: Math.max(size.width, span === null ? 0 : span.right - span.left), height: size.height }] as const;
      }
      return [part.project, { width: size.width, height: rowHeight }] as const;
    }),
  );
  const frameSizes: BlockSize[] = flow.map((part) => ({ id: part.project, ...frameSize.get(part.project)! }));
  const languageOf = new Map(parts.map((part) => [part.project, part.languages[0] ?? ''] as const));
  const partOf = new Map(parts.map((part) => [part.project, part] as const));
  // where a node stands from the middle of its block, caption band included
  const inBlock = (id: string): Point | undefined => {
    const part = partOf.get(projectOf.get(id) ?? '');
    const at = part?.placement.positions.get(id);
    return part && at ? { x: at.x - (part.min.x + part.max.x) / 2, y: at.y - (part.min.y + part.max.y) / 2 - part.caption.band / 2, z: 0 } : undefined;
  };
  // the boxes of the annex are centred under the layers they span
  const annexMiddles = new Map(annexes.map(({ part, span, layers }) => [part.project, { x: span === null ? 0 : (span.left + span.right) / 2, layers }] as const));
  const { arrangement, languageBoxes } = vault
    ? { arrangement: vaultRows(frameSizes, gap, annexMiddles), languageBoxes: [] }
    : kept
      ? { arrangement: keptArrangement(frameSizes, kept, gap), languageBoxes: [] }
      : arrangeParts({ graph, projectOf, sizes, languageOf, silos: options.languageSilos === true && (!cards || codeProjects), inBlock, gap, boxGap: Math.max(LANGUAGE_GAP_FACTOR * frame, 2 * gap), unit: options.unit });
  const cleared = arrangement.centers;

  // every vault layer has the same title band: share it so a layer with a shorter name cannot set its cards higher
  // and break the alignment of the bands (or slowly slide them apart on reseeding)
  const captionBand = vault ? Math.max(...parts.map((part) => part.caption.band)) : 0;
  const offsets = new Map<string, Point>();
  const blocks: ProjectBlock[] = flow.map((part) => {
    const { project, nodes, min, max, margin, label, languages, caption, vertical } = part;
    const target = cleared.get(project)!;
    const middle = { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 };
    // the rendering sits below the band of the caption; the layers of the flow share one Y origin, the annex its own
    offsets.set(project, { x: target.x - middle.x, y: target.y - (vault ? captionBand : caption.band) / 2 - vertical, z: -middle.z });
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
  // the bands, the row of the annex and the per-layer separation already keep the clusters clear. A second separation
  // here would nudge cards past the edge of the frame that was sized from their old places.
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

/**
 * The boxes where they stood (`kept`), with their sizes now: each pair that overlaps (`gap` kept between them) pushed
 * apart along the axis it overlaps the least on, until none does. They stand the same way from one another as before.
 */
export function keptArrangement(sizes: readonly BlockSize[], kept: readonly ProjectBlock[], gap: number): BlockArrangement {
  const before = new Map(kept.map((block) => [block.id, block] as const));
  const boxes = sizes.map((size) => ({ id: size.id, width: size.width, height: size.height, x: before.get(size.id)?.center.x ?? 0, y: before.get(size.id)?.center.y ?? 0 }));
  pushApart(boxes, gap);
  return {
    layers: new Map(boxes.map((box) => [box.id, before.get(box.id)?.layer ?? 0] as const)),
    centers: new Map(boxes.map((box) => [box.id, { x: box.x, y: box.y, z: 0 }] as const)),
    slack: new Map(boxes.map((box) => [box.id, 0] as const)),
  };
}

/** Whether a data model wants its clusters apart (laid out each on its own, in a grid). */
const apartOf = (options: PlacementOptions): boolean => options.clustersApart === true;

/** Which way each block stands from each other one: a unit vector, from the middle of the one to that of the other. */
export function directionsBetween(blocks: readonly ProjectBlock[]): Map<string, Map<string, Point>> {
  const ways = new Map<string, Map<string, Point>>();
  for (const block of blocks) {
    const row = new Map<string, Point>();
    for (const other of blocks) {
      if (other === block) continue;
      const [dx, dy] = [other.center.x - block.center.x, other.center.y - block.center.y];
      const length = Math.hypot(dx, dy);
      if (length > 1e-9) row.set(other.id, { x: dx / length, y: dy / length, z: 0 });
    }
    ways.set(block.id, row);
  }
  return ways;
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

/**
 * The layers of the flow side by side, their middles on one line; the boxes of the annex (`annexes`: the X of the middle
 * of each, and how many layers it lies under) in bands under them all, those under the fewest layers the highest. Boxes
 * that do not overlap share a band; the boxes of a band hang from its top.
 */
export function vaultRows(sizes: readonly BlockSize[], gap: number, annexes: ReadonlyMap<string, { x: number; layers: number }>): BlockArrangement {
  const flown = sizes.filter((size) => !annexes.has(size.id));
  const row = inRow(flown, gap);
  const below = sizes.filter((size) => annexes.has(size.id));
  if (below.length === 0) return row;
  const boxes = below.map((size) => ({ id: size.id, layers: annexes.get(size.id)!.layers, left: annexes.get(size.id)!.x - size.width / 2, right: annexes.get(size.id)!.x + size.width / 2 }));
  const bandOf = packBands(boxes, gap);
  const bands = Math.max(...bandOf.values()) + 1;
  const heights = Array.from({ length: bands }, (_, band) => Math.max(...below.filter((size) => bandOf.get(size.id) === band).map((size) => size.height)));
  const tops: number[] = [];
  let top = -Math.max(0, ...flown.map((size) => size.height)) / 2 - gap;
  for (const height of heights) {
    tops.push(top);
    top -= height + gap;
  }
  const centers = new Map(row.centers);
  const layers = new Map(row.layers);
  for (const size of below) {
    const band = bandOf.get(size.id)!;
    centers.set(size.id, { x: annexes.get(size.id)!.x, y: tops[band] - size.height / 2, z: 0 });
    layers.set(size.id, flown.length + band);
  }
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
  // the tests are set in the free places of the bubbles of the spheres: cards in a plane are laid out in their clusters like any other, none floats outside its rectangle
  if (options.tables) return placeWithoutTests(graph, options);
  const { rest, tests } = splitTests(graph);
  const base = placeWithoutTests(rest, options);
  return tests.length === 0 ? base : addTests(base, tests, graph.edges, options.unit);
}
