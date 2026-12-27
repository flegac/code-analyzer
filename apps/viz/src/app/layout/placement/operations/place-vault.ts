import type { Point } from '../../clusters/operations/cluster-bounds';
import { type Ball, enclosingBall } from '../../clusters/operations/enclosing-sphere';
import type { CodeGraph, CodeNode } from '../../../graph/model/code-graph';
import { VAULT_ATTRIBUTE } from '../../../graph/model/vault';
import { type ClearanceBox, type ClearanceLink, clearLinks } from './link-clearance';
import { CLUSTER_BAND, CLUSTER_BOX_MARGIN, cardSize, cardsExtent, compactClusterBoxes, placeTables, separateClusterBoxes } from './place-tables';
import type { Placement, PlacementOptions } from './placement';
import { seedDiscs } from './seed-discs';
import { type Disc, type DiscFreedom, type UntangledLink, untangle } from './untangle';

/** Room between two cards of a cluster, in node radii (times the node spacing): the links to the hub need more than a stub. */
const CARD_GAP = 1.5;
/** A Data Vault is laid out with more air between its cards and clusters: a link must never read as a micro-stroke. */
const VAULT_AIR = 1.5;
/** Room kept between the frames of two clusters of a Data Vault, in node radii: the arrows between them need a stub and a lane. */
const VAULT_BOX_GAP = 10;
/** Rounds spent drawing the linked clusters together once they are all set down without touching. */
const RELAX_ROUNDS = 120;
/** Beyond this many circles the rounds would cost too much: the first setting down, already clear, stays. */
const RELAX_LIMIT = 600;
/** Directions tried around each circle already set down, for the next one to touch it. */
const TANGENT_STEPS = 24;
/** Circles already set down, nearest the spot wanted, the next one is tried against. */
const NEAREST = 12;
/** The angles the cards of a circle are tried turned by: mirrors only, so the rectangular cells keep their axes. */
const FREE_TURNS = 1;
/** Turns the rectangles and the circles of the clusters take at moving the clusters apart, at most. */
const BOX_ROUNDS = 20;

/** How far a card reaches from its middle, whatever way it is turned: the circle around it. */
export const cardReachIn = (node: CodeNode, unit: number): number => {
  const { width, height } = cardSize(node, unit);
  return Math.hypot(width, height) / 2;
};


/**
 * The cards of a cluster in a block as square as its cards allow, the columns as many as bring its width nearest its
 * height, the cells left over taken from the corners furthest from the one the cluster is made of (its hub or its
 * link), which takes the cell nearest the middle, the other cards the cells nearest it. Three cards stand in an L, one
 * above the hub and one beside it. The cells are as wide as the widest card and as high as the highest, plus `gap`.
 */
export function blockAround(anchor: CodeNode | undefined, satellites: readonly CodeNode[], unit: number, gap: number): Map<string, Point> {
  const places = new Map<string, Point>();
  const cards = anchor ? [anchor, ...satellites] : [...satellites];
  if (cards.length === 0) return places;
  if (cards.length === 1) return places.set(cards[0].id, { x: 0, y: 0, z: 0 });
  // a cell is as wide as the widest card and as high as the highest: the room between two cards is then the same
  // along both axes. Only mirrors are tried on these cells (see FREE_TURNS), so the two axes never swap.
  let [stepX, stepY] = [0, 0];
  for (const node of cards) {
    const { width, height } = cardSize(node, unit);
    stepX = Math.max(stepX, width + gap);
    stepY = Math.max(stepY, height + gap);
  }
  // as many columns as make the block, cards as wide and high as they are, the nearest to a square; from three cards on
  // there are at least two of each, so that the cards are not all in one line
  const count = cards.length;
  let columns = 1;
  let squareness = Infinity;
  for (let tried = count >= 3 ? 2 : 1; tried <= (count >= 3 ? count - 1 : count); tried++) {
    const tall = Math.ceil(count / tried);
    const shape = Math.abs(Math.log((tried * stepX) / (tall * stepY)));
    // the fewer cells left empty, the better, between blocks as square
    if (shape < squareness - 1e-9 || (Math.abs(shape - squareness) <= 1e-9 && tried * tall < columns * Math.ceil(count / columns))) [columns, squareness] = [tried, shape];
  }
  const rows = Math.ceil(count / columns);
  // the cells from the middle of the block; the top row first, so that ties stand the same way every time
  const cells: { x: number; y: number }[] = [];
  for (let row = 0; row < rows; row++)
    for (let column = 0; column < columns; column++) cells.push({ x: (column - (columns - 1) / 2) * stepX, y: ((rows - 1) / 2 - row) * stepY });
  const middleFirst = (from: { x: number; y: number }) => (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot((a.x - from.x) / stepX, (a.y - from.y) / stepY) - Math.hypot((b.x - from.x) / stepX, (b.y - from.y) / stepY);
  const first = anchor ? [...cells].sort(middleFirst({ x: 0, y: 0 }))[0] : cells[0];
  // the cells furthest from the first are left empty: the corners of the block
  const kept = [...cells].sort(middleFirst(first)).slice(0, cards.length);
  const order = [...cards.slice(anchor ? 1 : 0)].sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id));
  const taken = anchor ? kept.filter((place) => place !== first) : kept;
  if (anchor) places.set(anchor.id, { x: first.x, y: first.y, z: 0 });
  order.forEach((node, at) => places.set(node.id, { x: taken[at].x, y: taken[at].y, z: 0 }));
  return places;
}

/** The cards of a Data Vault cluster around its hub or link, in a block. */
const vaultBlock = (nodes: readonly CodeNode[], unit: number, gap: number): Map<string, Point> => {
  const anchor = anchorOf(nodes);
  const around = nodes.filter((node) => node !== anchor);
  return blockAround(anchor, around, unit, gap);
};

/** The hub or the link a Data Vault cluster is made of, if it has one. */
const anchorOf = (nodes: readonly CodeNode[]): CodeNode | undefined => nodes.find((node) => node.attrs?.[VAULT_ATTRIBUTE] === 'hub' || node.attrs?.[VAULT_ATTRIBUTE] === 'link');

/** The circle of a cluster: its cards where `places` puts them, the circle the smallest holding them all. */
function discOf(id: string, nodes: readonly CodeNode[], unit: number, places: ReadonlyMap<string, Point>, bare: boolean): Disc {
  const reachOf = new Map(nodes.map((node) => [node.id, cardReachIn(node, unit)] as const));
  // the ball the viewer draws around the cluster is this one: the circles are kept apart as they will be seen
  const ball: Ball = enclosingBall([...places].map(([member, center]) => ({ center, radius: reachOf.get(member)! })));
  const offsets = new Map([...places].map(([member, at]) => [member, { x: at.x - ball.center.x, y: at.y - ball.center.y, z: 0 }] as const));
  // a card in no cluster is drawn without a sphere: only the height its card reaches is room it needs
  let [min, max] = [Infinity, -Infinity];
  for (const node of nodes) {
    const at = offsets.get(node.id);
    if (!at) continue;
    const half = cardSize(node, unit).height / 2;
    min = Math.min(min, at.y - half);
    max = Math.max(max, at.y + half);
  }
  return { id, radius: ball.radius, offsets, ...(Number.isFinite(min) && bare ? { vertical: { min, max } } : {}), x: 0, y: 0 };
}

const overlap = (a: Disc, b: Disc, gap: number): number => a.radius + b.radius + gap - Math.hypot(a.x - b.x, a.y - b.y);




/** True when the circle, where it is, keeps its room from every circle set down. */
const clear = (disc: Disc, placed: readonly Disc[], gap: number): boolean => placed.every((other) => overlap(disc, other, gap) <= 1e-6);

/**
 * Sets the circles down one by one, each next to those it is linked to the most: where it is wanted when it is free,
 * else touching one of the circles nearest that spot, at the place of them nearest it. No two circles overlap.
 */
function setDown(discs: Disc[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, gap: number): void {
  const byId = new Map(discs.map((disc) => [disc.id, disc] as const));
  const degree = (disc: Disc) => [...(weights.get(disc.id)?.values() ?? [])].reduce((sum, weight) => sum + weight, 0);
  const pending = new Set(discs.map((disc) => disc.id));
  const placed: Disc[] = [];
  const pull = new Map<string, number>();
  const rank = (a: Disc, b: Disc) => (pull.get(b.id) ?? 0) - (pull.get(a.id) ?? 0) || degree(b) - degree(a) || b.radius - a.radius || a.id.localeCompare(b.id);

  while (pending.size > 0) {
    const disc = [...pending].map((id) => byId.get(id)!).sort(rank)[0];
    pending.delete(disc.id);
    const neighbours = [...(weights.get(disc.id) ?? [])].map(([id, weight]) => ({ other: byId.get(id)!, weight })).filter(({ other }) => !pending.has(other.id) && other !== disc);
    const total = neighbours.reduce((sum, { weight }) => sum + weight, 0);
    // towards its neighbours set down; the one with none on the rim of what is there, nearest the middle
    const target =
      total > 0
        ? { x: neighbours.reduce((sum, { other, weight }) => sum + other.x * weight, 0) / total, y: neighbours.reduce((sum, { other, weight }) => sum + other.y * weight, 0) / total }
        : { x: 0, y: 0 };
    [disc.x, disc.y] = [target.x, target.y];
    if (!clear(disc, placed, gap)) {
      const near = [...placed].sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - a.radius - (Math.hypot(b.x - target.x, b.y - target.y) - b.radius)).slice(0, NEAREST);
      let best: { x: number; y: number; distance: number } | null = null;
      for (const other of near) {
        const reach = other.radius + disc.radius + gap * 1.0001;
        for (let step = 0; step < TANGENT_STEPS; step++) {
          const angle = (2 * Math.PI * step) / TANGENT_STEPS;
          [disc.x, disc.y] = [other.x + reach * Math.cos(angle), other.y + reach * Math.sin(angle)];
          const distance = Math.hypot(disc.x - target.x, disc.y - target.y);
          if ((best === null || distance < best.distance) && clear(disc, placed, gap)) best = { x: disc.x, y: disc.y, distance };
        }
      }
      // all round the nearest ones taken: further out, on a spiral, until there is room
      for (let turn = 1; best === null; turn++) {
        const angle = turn * 2.399963;
        const distance = Math.sqrt(turn) * (disc.radius + gap);
        [disc.x, disc.y] = [target.x + distance * Math.cos(angle), target.y + distance * Math.sin(angle)];
        if (clear(disc, placed, gap)) best = { x: disc.x, y: disc.y, distance };
      }
      [disc.x, disc.y] = [best.x, best.y];
    }
    placed.push(disc);
    for (const [id, weight] of weights.get(disc.id) ?? []) if (pending.has(id)) pull.set(id, (pull.get(id) ?? 0) + weight);
  }
}

/**
 * Stacks circles that have no link between them in one vertical line, with room between them. Cross-layer links then
 * leave such a layer as parallel strokes, one per card, instead of crossing one another across a grid of columns.
 */
export function spreadAlone(discs: Disc[], gap: number): void {
  if (discs.length === 0) return;
  // a card is wider than it is high: the cell of a circle is the height its cards reach, not its whole diameter
  const reach = (disc: Disc) => disc.vertical ?? { min: -disc.radius, max: disc.radius };
  const total = discs.reduce((sum, disc) => sum + reach(disc).max - reach(disc).min + gap, 0);
  let cursor = -total / 2;
  for (const disc of discs) {
    const { min, max } = reach(disc);
    [disc.x, disc.y] = [0, cursor - min];
    cursor += max - min + gap;
  }
}

/** Pushes apart the circles that overlap, the smaller moving the more; true when none overlaps any more. */
function separate(discs: Disc[], gap: number, rounds: number): boolean {
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < discs.length; i++)
      for (let j = i + 1; j < discs.length; j++) {
        const [a, b] = [discs[i], discs[j]];
        const depth = overlap(a, b, gap);
        if (depth <= 1e-6) continue;
        moved = true;
        let [dx, dy] = [b.x - a.x, b.y - a.y];
        let distance = Math.hypot(dx, dy);
        if (distance < 1e-9) [dx, dy, distance] = [Math.cos(i + j), Math.sin(i + j), 1];
        const share = (a.radius * a.radius) / (a.radius * a.radius + b.radius * b.radius || 1);
        const push = depth * 1.0001;
        a.x -= (dx / distance) * push * (1 - share);
        a.y -= (dy / distance) * push * (1 - share);
        b.x += (dx / distance) * push * share;
        b.y += (dy / distance) * push * share;
      }
    if (!moved) return true;
  }
  return false;
}

/** Draws the linked circles together and all of them a little towards the middle, then pushes the overlapping ones apart; kept only when none overlaps in the end. */
function relax(discs: Disc[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, gap: number): void {
  if (discs.length < 3 || discs.length > RELAX_LIMIT) return;
  const before = discs.map((disc) => ({ x: disc.x, y: disc.y }));
  const byId = new Map(discs.map((disc) => [disc.id, disc] as const));
  const strongest = Math.max(1, ...[...weights.values()].flatMap((row) => [...row.values()]));
  for (let round = 0; round < RELAX_ROUNDS; round++) {
    const heat = 1 - round / RELAX_ROUNDS;
    for (const disc of discs) {
      for (const [id, weight] of weights.get(disc.id) ?? []) {
        const other = byId.get(id)!;
        if (other.id < disc.id) continue;
        const distance = Math.hypot(other.x - disc.x, other.y - disc.y);
        const slack = distance - (disc.radius + other.radius + gap);
        if (slack <= 0 || distance < 1e-9) continue;
        const pull = 0.25 * heat * (0.5 + 0.5 * (weight / strongest)) * slack;
        const [ux, uy] = [(other.x - disc.x) / distance, (other.y - disc.y) / distance];
        const share = (disc.radius * disc.radius) / (disc.radius * disc.radius + other.radius * other.radius || 1);
        disc.x += ux * pull * (1 - share);
        disc.y += uy * pull * (1 - share);
        other.x -= ux * pull * share;
        other.y -= uy * pull * share;
      }
      disc.x *= 1 - 0.02 * heat;
      disc.y *= 1 - 0.02 * heat;
    }
    separate(discs, gap, 4);
  }
  if (!separate(discs, gap, 400)) discs.forEach((disc, index) => ([disc.x, disc.y] = [before[index].x, before[index].y]));
}

/**
 * Draws the linked circles nearer to one another, along the way their links lead: the move is kept only when the links
 * are really shorter and no circle overlaps another. This is the last word on where the clusters stand, after the turns
 * that cleared the crossings; their cards keep their places inside them.
 */
export function shortenLinks(discs: Disc[], weights: ReadonlyMap<string, ReadonlyMap<string, number>>, gap: number): void {
  if (discs.length < 2 || discs.length > RELAX_LIMIT) return;
  const before = discs.map((disc) => ({ x: disc.x, y: disc.y }));
  const cost = (): number => {
    let total = 0;
    for (const [id, row] of weights) {
      const from = discs.find((disc) => disc.id === id)!;
      for (const [other, weight] of row) {
        if (id >= other) continue;
        const to = discs.find((disc) => disc.id === other)!;
        total += weight * Math.max(0, Math.hypot(to.x - from.x, to.y - from.y) - from.radius - to.radius);
      }
    }
    return total;
  };
  const base = cost();
  const byId = new Map(discs.map((disc) => [disc.id, disc] as const));
  for (let round = 0; round < 40; round++) {
    const heat = 1 - round / 40;
    for (const disc of discs) {
      let [sumX, sumY, total] = [0, 0, 0];
      for (const [id, weight] of weights.get(disc.id) ?? []) {
        const other = byId.get(id)!;
        sumX += other.x * weight;
        sumY += other.y * weight;
        total += weight;
      }
      if (total === 0) continue;
      disc.x += ((sumX / total - disc.x) * 0.2 * heat);
      disc.y += ((sumY / total - disc.y) * 0.2 * heat);
    }
    separate(discs, gap, 4);
  }
  if (!separate(discs, gap, 400) || cost() >= base - 1e-6) discs.forEach((disc, index) => ([disc.x, disc.y] = [before[index].x, before[index].y]));
}

/**
 * The tables of a Data Vault in a plane: each hub and each link at the middle of its cluster of satellites, the circle
 * around them the cluster; the clusters, and the tables in none, are circles set down without overlapping, each near
 * those it is linked to (a link between the hubs it joins). `beyond` are the links to tables laid out apart (in the
 * box of another layer), on the side they stand: the cards leave them the way clear.
 */
export function placeVault(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed' | 'grid'>, beyond: readonly UntangledLink[] = []): Placement {
  return placeInDiscs(graph, options, (nodes, _part, cardGap) => vaultBlock(nodes, options.unit, cardGap), { turns: FREE_TURNS }, beyond, true);
}

/**
 * The tables of a data model in a plane, each group of tables in a circle of its own: inside it, laid out in layers by
 * `placeTables` (a table above those it refers to); the circles, which the viewer draws as the spheres of the clusters,
 * set down without overlapping, each near those it is linked to. `beyond` are the links to tables in other boxes,
 * towards the box they stand in: the cards leave them the way clear, so that they cross the fewest links and cards.
 */
export function placeTableClusters(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed'>, beyond: readonly UntangledLink[] = []): Placement {
  return placeInDiscs(graph, options, (_nodes, part) => new Map(placeTables(part, options).positions), { turns: 0 }, beyond, false, true);
}

/**
 * The cards of each cluster (and each card in none) placed by `arrange` around any middle, in the circle the smallest
 * holding them. The circles are set down near those they are linked to, then moved, mirrored or turned for the links
 * to cross the fewest cards. No circle overlaps another.
 */
function placeInDiscs(
  graph: CodeGraph,
  options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed' | 'grid'>,
  arrange: (nodes: readonly CodeNode[], part: CodeGraph, cardGap: number) => ReadonlyMap<string, Point>,
  freedom: DiscFreedom,
  beyond: readonly UntangledLink[] = [],
  /** Whether each cluster is drawn with a band over its cards holding its title. */
  titled = false,
  /** Whether the clusters are then drawn together, as close as their rectangles allow: no room left unused. */
  compact = false,
): Placement {
  const { unit } = options;
  const spacing = options.spacing ?? 1;
  const air = titled ? VAULT_AIR : 1;
  const cardGap = CARD_GAP * spacing * unit * air;
  const boxGap = Math.max(2 * CLUSTER_BOX_MARGIN * unit, titled ? VAULT_BOX_GAP * unit : 0);
  // the circles must keep at least the room the drawn boxes need: less would make the two separations fight each other
  const gap = Math.max(Math.max(options.gap, cardGap) * air, boxGap);
  const attribute = options.groupAttribute ?? 'cluster';

  const members = new Map<string, CodeNode[]>();
  const discOfNode = new Map<string, string>();
  for (const node of graph.nodes) {
    const group = node.attrs?.[attribute];
    // a table in no cluster is a circle of its own
    const id = typeof group === 'string' ? `cluster:${group}` : `node:${node.id}`;
    members.set(id, [...(members.get(id) ?? []), node]);
    discOfNode.set(node.id, id);
  }
  const discs = [...members]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, nodes]) => {
      const ids = new Set(nodes.map((node) => node.id));
      const part: CodeGraph = { ...graph, nodes, edges: graph.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
      return discOf(id, nodes, unit, arrange(nodes, part, cardGap), !id.startsWith('cluster:'));
    });

  const weights = new Map<string, Map<string, number>>();
  const add = (from: string, to: string, weight: number) => {
    const row = weights.get(from) ?? new Map<string, number>();
    row.set(to, (row.get(to) ?? 0) + weight);
    weights.set(from, row);
  };
  for (const edge of graph.edges) {
    const [from, to] = [discOfNode.get(edge.source), discOfNode.get(edge.target)];
    if (!from || !to || from === to) continue;
    add(from, to, edge.count ?? 1);
    add(to, from, edge.count ?? 1);
  }

  // a layer of tables with no reference between them has nothing to pull together: give them a regular, roomy grid
  const alone = weights.size === 0;
  if (alone) spreadAlone(discs, gap);
  else {
    setDown(discs, weights, gap);
    relax(discs, weights, gap);
  }
  // a placement seen before is taken back where it still holds: its crossings were cleared when it was first laid
  // out, so doing that again would only move its clusters from where the rest of the layout expects them
  const taken = options.seed ? seedDiscs(discs, options.seed) : 0;
  // a whole layout seen before is already apart; when only part of it was taken back, push the changed circles clear
  if (taken > 0 && taken < discs.length) separate(discs, gap, 400);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const links = graph.edges.filter((edge) => edge.source !== edge.target).map((edge) => ({ source: edge.source, target: edge.target, weight: edge.count ?? 1 }));
  if (taken === 0 && !alone) {
    untangle(discs, [...links, ...beyond], (id) => cardSize(nodes.get(id)!, unit), gap, { turns: freedom.turns });
    // the crossings are clear: now bring the linked clusters as close as their circles allow; a layout seen before
    // already has that place, so a later opening keeps it instead of shortening it again and stretching the layers
    if (!options.seed) shortenLinks(discs, weights, gap);
  }

  const positions = new Map<string, Point>();
  const settle = (): void => {
    for (const disc of discs) for (const [id, at] of disc.offsets) positions.set(id, { x: disc.x + at.x, y: disc.y + at.y, z: 0 });
  };
  settle();
  // links from one cluster to another run beside the boxes in the way: push such a box aside, as for project blocks
  const clearLinkBoxes = (): boolean => {
    // bounded: a large vault would spend more time clearing every link than drawing it
    if (discs.length < 3 || discs.length > 120 || graph.edges.length > 600) return false;
    const boxes = new Map<string, ClearanceBox>();
    for (const disc of discs) {
      const extent = cardsExtent(members.get(disc.id)!, positions, unit);
      const margin = CLUSTER_BOX_MARGIN * unit;
      const band = titled ? CLUSTER_BAND * unit : 0;
      boxes.set(disc.id, {
        id: disc.id,
        center: { x: (extent.min.x + extent.max.x) / 2, y: (extent.min.y + extent.max.y) / 2 + band / 2, z: 0 },
        width: extent.max.x - extent.min.x + 2 * margin,
        height: extent.max.y - extent.min.y + 2 * margin + band,
      });
    }
    const links: ClearanceLink[] = [];
    for (const edge of graph.edges) {
      if (edge.kind === 'contains') continue;
      const [from, to] = [discOfNode.get(edge.source), discOfNode.get(edge.target)];
      if (!from || !to || from === to) continue;
      const [sourceAt, targetAt] = [positions.get(edge.source), positions.get(edge.target)];
      if (!sourceAt || !targetAt) continue;
      links.push({
        source: from,
        target: to,
        sourceOffset: { x: sourceAt.x - boxes.get(from)!.center.x, y: sourceAt.y - boxes.get(from)!.center.y, z: 0 },
        targetOffset: { x: targetAt.x - boxes.get(to)!.center.x, y: targetAt.y - boxes.get(to)!.center.y, z: 0 },
      });
    }
    if (links.length === 0) return false;
    // only the clusters drawn as frames move: a lone card keeps its place in the layout
    const framedDiscs = new Set(
      graph.nodes
        .filter((node) => node.attrs?.[VAULT_ATTRIBUTE] === 'satellite' && typeof node.attrs?.['cluster'] === 'string')
        .map((node) => `cluster:${node.attrs!['cluster']}`),
    );
    const moved = clearLinks([...boxes.values()], links, { clearance: boxGap, gap: boxGap, passes: 2 });
    let changed = false;
    for (const disc of discs) {
      if (!framedDiscs.has(disc.id)) continue;
      const [before, after] = [boxes.get(disc.id)!.center, moved.get(disc.id)!];
      let [dx, dy] = [after.x - before.x, after.y - before.y];
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) continue;
      // a nudge clears a crossing, it does not send a linked cluster to the other side of the drawing
      const limit = 2 * boxGap;
      if (length > limit) [dx, dy] = [(dx * limit) / length, (dy * limit) / length];
      disc.x += dx;
      disc.y += dy;
      changed = true;
    }
    return changed;
  };
  // a whole placement taken back was already cleared: nudging it again would make it drift on every opening
  if (taken < discs.length && clearLinkBoxes()) settle();
  // the clusters are drawn as the rectangles round their cards, which the circles around them do not keep apart at the
  // corners: the few whose rectangles (margin included) meet are pushed apart, those that do not are left where they are.
  // The circles are kept apart too, so that what moved for one does not undo the other: the two take turns, the
  // rectangles having the last word
  for (let round = 0; round < BOX_ROUNDS; round++) {
    const apart = separateClusterBoxes(graph.nodes, positions, unit, attribute, boxGap, titled ? CLUSTER_BAND * unit : 0);
    let moved = false;
    for (const disc of discs) {
      const [id] = [...disc.offsets.keys()];
      const [now, then] = [apart.get(id), positions.get(id)];
      if (!now || !then || (Math.abs(now.x - then.x) < 1e-9 && Math.abs(now.y - then.y) < 1e-9)) continue;
      moved = true;
      disc.x += now.x - then.x;
      disc.y += now.y - then.y;
    }
    if (!moved) break;
    if (round < BOX_ROUNDS - 1) separate(discs, gap, 400);
    settle();
  }
  // the nudge that cleared the links must not leave two cluster circles touching
  separate(discs, gap, 400);
  settle();
  // the circles keep more room than the rectangles drawn need: draw the clusters together, the rectangles apart
  if (compact) for (const [id, at] of compactClusterBoxes(graph.nodes, positions, unit, attribute, boxGap, titled ? CLUSTER_BAND * unit : 0)) positions.set(id, at);
  return {
    kind: 'whole',
    systems: [],
    solarClusters: [],
    blocks: [],
    languageBoxes: [],
    positions,
    systemOf: () => undefined,
    blockOf: () => undefined,
    positionOf: (id) => positions.get(id),
  };
}

/**
 * The box holding the cards of a Data Vault laid out by `placeVault` and the spheres drawn around its clusters (the
 * smallest ball holding the circles of their cards, which may reach past the cards themselves).
 */
export function vaultExtent(nodes: readonly CodeNode[], positions: ReadonlyMap<string, Point>, unit: number, attribute: string | null): { min: Point; max: Point } {
  const min = { x: Infinity, y: Infinity, z: 0 };
  const max = { x: -Infinity, y: -Infinity, z: 0 };
  const include = (x: number, y: number, reach: number): void => {
    min.x = Math.min(min.x, x - reach);
    max.x = Math.max(max.x, x + reach);
    min.y = Math.min(min.y, y - reach);
    max.y = Math.max(max.y, y + reach);
  };
  const clusters = new Map<string, { center: Point; radius: number }[]>();
  const tops = new Map<string, number>();
  for (const node of nodes) {
    const at = positions.get(node.id);
    if (!at) continue;
    const reach = cardReachIn(node, unit);
    include(at.x, at.y, reach);
    const group = node.attrs?.[attribute ?? 'cluster'];
    if (typeof group === 'string') {
      clusters.set(group, [...(clusters.get(group) ?? []), { center: at, radius: reach }]);
      tops.set(group, Math.max(tops.get(group) ?? -Infinity, at.y + cardSize(node, unit).height / 2));
    }
  }
  for (const [group, circles] of clusters) {
    const ball = enclosingBall(circles);
    include(ball.center.x, ball.center.y, ball.radius);
    // the band holding the title stands over the cards of the cluster
    max.y = Math.max(max.y, (tops.get(group) ?? -Infinity) + (CLUSTER_BAND + CLUSTER_BOX_MARGIN) * unit);
  }
  return Number.isFinite(min.x) ? { min, max } : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
}
