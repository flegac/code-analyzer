import type { Point } from '../cluster/cluster-bounds';
import { type Ball, enclosingBall } from '../cluster/enclosing-sphere';
import type { CodeGraph, CodeNode } from '../graph/code-graph';
import { VAULT_ATTRIBUTE } from '../graph/vault';
import { cardSize, placeTables } from './place-tables';
import type { Placement, PlacementOptions } from './placement';
import { seedDiscs } from './seed-discs';
import { type Disc, type DiscFreedom, type UntangledLink, untangle } from './untangle';

/** Room between two cards of a cluster, in node radii (times the node spacing). */
const CARD_GAP = 1.5;
/** Rounds spent drawing the linked clusters together once they are all set down without touching. */
const RELAX_ROUNDS = 120;
/** Beyond this many circles the rounds would cost too much: the first setting down, already clear, stays. */
const RELAX_LIMIT = 600;
/** Directions tried around each circle already set down, for the next one to touch it. */
const TANGENT_STEPS = 24;
/** Circles already set down, nearest the spot wanted, the next one is tried against. */
const NEAREST = 12;

/** How far a card reaches from its middle, whatever way it is turned: the circle around it. */
export const cardReachIn = (node: CodeNode, unit: number): number => {
  const { width, height } = cardSize(node, unit);
  return Math.hypot(width, height) / 2;
};


/**
 * The cards of a cluster around the one it is made of (its hub or its link), in rings: each card takes a slot as wide as
 * the widest one, so none touches another; the rings are as many as needed.
 */
export function ringAround(anchor: CodeNode | undefined, satellites: readonly CodeNode[], unit: number, gap: number): Map<string, Point> {
  const places = new Map<string, Point>();
  const centre = anchor ? cardReachIn(anchor, unit) : 0;
  if (anchor) places.set(anchor.id, { x: 0, y: 0, z: 0 });
  if (satellites.length === 0) return places;
  const widest = Math.max(...satellites.map((node) => cardReachIn(node, unit)));
  const slot = 2 * widest + gap;
  if (!anchor && satellites.length === 1) {
    places.set(satellites[0].id, { x: 0, y: 0, z: 0 });
    return places;
  }
  let radius = anchor ? centre + gap + widest : slot / 2;
  let ring = 0;
  for (let start = 0; start < satellites.length; ring++) {
    // a ring holds as many cards as keep a slot from one another (the chord between two neighbours), the rings a slot apart
    const room = Math.max(2, Math.floor(Math.PI / Math.asin(Math.min(1, slot / (2 * radius)))));
    const held = satellites.slice(start, start + room);
    const step = (2 * Math.PI) / held.length;
    held.forEach((node, index) => {
      // from the top, every other ring half a slot round, so that its cards stand between those of the ring inside
      const angle = Math.PI / 2 + (index + (ring % 2) / 2) * step;
      places.set(node.id, { x: radius * Math.cos(angle), y: radius * Math.sin(angle), z: 0 });
    });
    start += held.length;
    radius += slot;
  }
  return places;
}

/** The cards of a Data Vault cluster around its hub or link, in rings. */
const vaultRings = (nodes: readonly CodeNode[], unit: number, gap: number): Map<string, Point> => {
  const anchor = nodes.find((node) => node.attrs?.[VAULT_ATTRIBUTE] === 'hub' || node.attrs?.[VAULT_ATTRIBUTE] === 'link');
  const around = nodes.filter((node) => node !== anchor).sort((a, b) => (a.name ?? a.id).localeCompare(b.name ?? b.id));
  return ringAround(anchor, around, unit, gap);
};

/** The circle of a cluster: its cards where `places` puts them, the circle the smallest holding them all. */
function discOf(id: string, nodes: readonly CodeNode[], unit: number, places: ReadonlyMap<string, Point>): Disc {
  const reachOf = new Map(nodes.map((node) => [node.id, cardReachIn(node, unit)] as const));
  // the ball the viewer draws around the cluster is this one: the circles are kept apart as they will be seen
  const ball: Ball = enclosingBall([...places].map(([member, center]) => ({ center, radius: reachOf.get(member)! })));
  const offsets = new Map([...places].map(([member, at]) => [member, { x: at.x - ball.center.x, y: at.y - ball.center.y, z: 0 }] as const));
  return { id, radius: ball.radius, offsets, x: 0, y: 0 };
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
 * The tables of a Data Vault in a plane: each hub and each link at the middle of the ring of its satellites, the circle
 * around them the cluster; the clusters, and the tables in none, are circles set down without overlapping, each near
 * those it is linked to (a link between the hubs it joins). `beyond` are the links to tables laid out apart (in the
 * box of another layer), on the side they stand: the cards leave them the way clear.
 */
export function placeVault(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed'>, beyond: readonly UntangledLink[] = []): Placement {
  return placeInDiscs(graph, options, (nodes, _part, cardGap) => vaultRings(nodes, options.unit, cardGap), { turns: true }, beyond);
}

/**
 * The tables of a data model in a plane, each group of tables in a circle of its own: inside it, laid out in layers by
 * `placeTables` (a table above those it refers to); the circles, which the viewer draws as the spheres of the clusters,
 * set down without overlapping, each near those it is linked to.
 */
export function placeTableClusters(graph: CodeGraph, options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed'>): Placement {
  return placeInDiscs(graph, options, (_nodes, part) => new Map(placeTables(part, options).positions), { turns: false });
}

/**
 * The cards of each cluster (and each card in none) placed by `arrange` around any middle, in the circle the smallest
 * holding them; the circles set down apart, without overlapping, each near those it is linked to the most, then moved,
 * mirrored or turned (as `freedom` lets them) for the links to cross the fewest cards (see `untangle`).
 */
function placeInDiscs(
  graph: CodeGraph,
  options: Pick<PlacementOptions, 'unit' | 'spacing' | 'gap' | 'groupAttribute' | 'seed'>,
  arrange: (nodes: readonly CodeNode[], part: CodeGraph, cardGap: number) => ReadonlyMap<string, Point>,
  freedom: DiscFreedom,
  beyond: readonly UntangledLink[] = [],
): Placement {
  const { unit } = options;
  const spacing = options.spacing ?? 1;
  const cardGap = CARD_GAP * spacing * unit;
  const gap = Math.max(options.gap, cardGap);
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
      return discOf(id, nodes, unit, arrange(nodes, part, cardGap));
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

  setDown(discs, weights, gap);
  relax(discs, weights, gap);
  // a placement seen before is taken back where it still holds: the untangling goes on from where it was left
  if (options.seed && seedDiscs(discs, options.seed) > 0) separate(discs, gap, 400);
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const links = graph.edges.filter((edge) => edge.source !== edge.target).map((edge) => ({ source: edge.source, target: edge.target, weight: edge.count ?? 1 }));
  untangle(discs, [...links, ...beyond], (id) => cardSize(nodes.get(id)!, unit), gap, freedom);

  const positions = new Map<string, Point>();
  for (const disc of discs) for (const [id, at] of disc.offsets) positions.set(id, { x: disc.x + at.x, y: disc.y + at.y, z: 0 });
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
  for (const node of nodes) {
    const at = positions.get(node.id);
    if (!at) continue;
    const reach = cardReachIn(node, unit);
    include(at.x, at.y, reach);
    const group = node.attrs?.[attribute ?? 'cluster'];
    if (typeof group === 'string') clusters.set(group, [...(clusters.get(group) ?? []), { center: at, radius: reach }]);
  }
  for (const circles of clusters.values()) {
    const ball = enclosingBall(circles);
    include(ball.center.x, ball.center.y, ball.radius);
  }
  return Number.isFinite(min.x) ? { min, max } : { min: { x: 0, y: 0, z: 0 }, max: { x: 0, y: 0, z: 0 } };
}
