import type { Point } from '../cluster/cluster-bounds';
import type { CaptionLayout } from '../cluster/project-block';
import type { CodeGraph } from '../graph/code-graph';

/** The room a block takes, before it is placed. */
export interface BlockSize {
  id: string;
  width: number;
  height: number;
}

export interface BlockArrangement {
  layers: ReadonlyMap<string, number>;
  /** Where the middle of each block goes. */
  centers: ReadonlyMap<string, Point>;
  /** How far a block may move vertically without leaving the height of its row. */
  slack: ReadonlyMap<string, number>;
}

const SWEEPS = 6;
/** The width of the whole drawing, as a multiple of its height, that wrapping the layers aims at. */
const TARGET_ASPECT = 1.6;
const LANGUAGES: Readonly<Record<string, string>> = {
  rs: 'Rust', ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', jsx: 'JavaScript', py: 'Python', java: 'Java', kt: 'Kotlin',
  go: 'Go', c: 'C', h: 'C', cc: 'C++', cpp: 'C++', hpp: 'C++', cs: 'C#', sql: 'SQL', rb: 'Ruby', php: 'PHP', swift: 'Swift',
};

/**
 * The sub-project of every node. A node the parser left without one (a folder holding several projects, a library) joins
 * the project most of its neighbours belong to, so that no node stands outside the blocks; what nothing tells apart goes
 * to the biggest project. Empty when there are fewer than two projects, counting the `known` ones the graph shows no node of.
 */
export function projectsOfNodes(graph: CodeGraph, known: readonly string[] = []): Map<string, string> {
  const own = new Map<string, string>();
  for (const node of graph.nodes) {
    const project = node.attrs?.['project'];
    if (typeof project === 'string') own.set(node.id, project);
  }
  const sizes = new Map<string, number>();
  for (const project of own.values()) sizes.set(project, (sizes.get(project) ?? 0) + 1);
  if (sizes.size === 0 || new Set([...sizes.keys(), ...known]).size < 2) return new Map();

  const biggest = [...sizes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  const neighbours = new Map<string, string[]>();
  for (const edge of graph.edges) {
    for (const [from, to] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
      const list = neighbours.get(from);
      if (list) list.push(to);
      else neighbours.set(from, [to]);
    }
  }

  const result = new Map(own);
  const loose = graph.nodes.filter((node) => !own.has(node.id));
  for (let pass = 0; pass < 3 && loose.some((node) => !result.has(node.id)); pass++) {
    const known = new Map(result);
    for (const node of loose) {
      if (result.has(node.id)) continue;
      const votes = new Map<string, number>();
      for (const other of neighbours.get(node.id) ?? []) {
        const project = known.get(other);
        if (project !== undefined) votes.set(project, (votes.get(project) ?? 0) + 1);
      }
      const winner = [...votes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (winner) result.set(node.id, winner[0]);
    }
  }
  for (const node of loose) if (!result.has(node.id)) result.set(node.id, biggest);
  return result;
}

/** How much each project uses each other one, over the links that leave a project (`'a\u0000b'` is a using b). */
export function projectUses(graph: CodeGraph, projectOf: ReadonlyMap<string, string>): Map<string, number> {
  const uses = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.kind === 'contains') continue;
    const from = projectOf.get(edge.source);
    const to = projectOf.get(edge.target);
    if (from === undefined || to === undefined || from === to) continue;
    const key = `${from}\u0000${to}`;
    uses.set(key, (uses.get(key) ?? 0) + (edge.count ?? 1));
  }
  return uses;
}

/** The file languages of a project's nodes, the most used first. */
export function languagesOf(graph: CodeGraph, projectOf: ReadonlyMap<string, string>, project: string): string[] {
  const counts = new Map<string, number>();
  for (const node of graph.nodes) {
    const file = node.loc?.file;
    if (!file || projectOf.get(node.id) !== project) continue;
    const language = LANGUAGES[file.slice(file.lastIndexOf('.') + 1).toLowerCase()];
    if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([language]) => language);
}

/** The frame label of a project: its path, or the end of it when it is long. */
export function blockLabel(project: string): string {
  const parts = project.split('/');
  return project.length <= 28 ? project : parts.slice(-2).join('/');
}

/** Width of a character of a caption, in line heights. */
const CHAR_WIDTH = 0.6;
/** Room around the text of a caption, in line heights. */
const CAPTION_PAD = 0.6;
const LINE_SPACING = 1.25;
const MAX_CAPTION_LINES = 3;
/** The smallest line of a caption, in node radii, and its share of the block it names. */
const MIN_LINE_RADII = 3;
const LINE_SHARE = 0.07;

/** The pieces of a caption a line may begin with: the parts of the path (cut after `/`, `-`, `_`, `.`), then the languages and the size. */
export function captionPieces(label: string, languages: readonly string[], nodeCount: number): string[] {
  const path = label.split(/(?<=[/\-_.])/).filter((piece) => piece !== '');
  const facts = [languages.slice(0, 3).join(' + '), `${nodeCount} nodes`].filter((fact) => fact !== '');
  return [...path, ...facts.map((fact) => ` · ${fact}`)];
}

/** Cuts the pieces into `count` consecutive lines, the longest as short as it can be (linear partition). */
function balance(pieces: readonly string[], count: number): string[] {
  const size = pieces.length;
  const prefix = pieces.reduce((sums, piece) => [...sums, sums[sums.length - 1] + piece.length], [0]);
  const span = (from: number, to: number): number => prefix[to] - prefix[from];
  const best: number[][] = Array.from({ length: count + 1 }, () => Array<number>(size + 1).fill(Infinity));
  const cut: number[][] = Array.from({ length: count + 1 }, () => Array<number>(size + 1).fill(0));
  best[0][0] = 0;
  for (let lines = 1; lines <= count; lines++) {
    for (let end = lines; end <= size; end++) {
      for (let from = lines - 1; from < end; from++) {
        const cost = Math.max(best[lines - 1][from], span(from, end));
        if (cost < best[lines][end]) {
          best[lines][end] = cost;
          cut[lines][end] = from;
        }
      }
    }
  }
  const lines: string[] = [];
  for (let end = size, remaining = count; remaining > 0; remaining--) {
    const from = cut[remaining][end];
    lines.unshift(pieces.slice(from, end).join('').replace(/^\s*·?\s*/, ''));
    end = from;
  }
  return lines;
}

/**
 * Puts the caption of a block in a band of its own above its rendering, on as many lines (one to three, cut between the
 * parts of the name) as bring the whole block nearest to a square, which is what packs best. The block is as wide as the
 * rendering or the caption, whichever is wider. The text is as big as the one of the biggest block (`reference`), so
 * that the names of small and big projects read alike.
 */
export function layoutCaption(pieces: readonly string[], content: { width: number; height: number }, unit: number, reference = 0): CaptionLayout {
  const lineHeight = Math.max(MIN_LINE_RADII * unit, LINE_SHARE * Math.max(content.width, content.height, reference));
  const candidates = Array.from({ length: Math.min(MAX_CAPTION_LINES, Math.max(1, pieces.length)) }, (_, index) => {
    const lines = balance(pieces, index + 1);
    const text = (Math.max(...lines.map((line) => line.length)) * CHAR_WIDTH + 2 * CAPTION_PAD) * lineHeight;
    const width = Math.max(content.width, text);
    const band = ((index + 1) * LINE_SPACING + CAPTION_PAD) * lineHeight;
    return { lines, lineHeight, band, width, text, score: Math.abs(Math.log(width / (content.height + band))) };
  });
  // as few lines as the rendering allows; when the name is wider than it whatever the lines, the nearest to a square
  const fitting = candidates.find((candidate) => candidate.text <= content.width);
  const chosen = fitting ?? candidates.reduce((best, candidate) => (candidate.score < best.score - 1e-9 ? candidate : best));
  return { lines: chosen.lines, lineHeight: chosen.lineHeight, band: chosen.band, width: chosen.width };
}

/** Strongly connected components of a small directed graph (Tarjan). */
function components(ids: readonly string[], successors: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const found: string[][] = [];
  let counter = 0;
  const visit = (id: string): void => {
    index.set(id, counter);
    low.set(id, counter);
    counter++;
    stack.push(id);
    onStack.add(id);
    for (const next of successors.get(id) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(id, Math.min(low.get(id)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(id, Math.min(low.get(id)!, index.get(next)!));
      }
    }
    if (low.get(id) === index.get(id)) {
      const part: string[] = [];
      let top: string;
      do {
        top = stack.pop()!;
        onStack.delete(top);
        part.push(top);
      } while (top !== id);
      found.push(part);
    }
  };
  for (const id of ids) if (!index.has(id)) visit(id);
  return found;
}

/**
 * The layer of every project, worked out from what uses what alone: a project nobody uses is on the first layer, and
 * each one stands below everything that uses it. Of two projects that use each other, the one that is used less follows
 * the other; whatever cycle remains is kept on one layer. A project no one is related to goes on the first layer.
 */
export function layerProjects(ids: readonly string[], uses: ReadonlyMap<string, number>): Map<string, number> {
  const weight = (from: string, to: string): number => uses.get(`${from}\u0000${to}`) ?? 0;
  const successors = new Map<string, string[]>();
  for (const from of ids) {
    for (const to of ids) {
      if (from === to) continue;
      const forward = weight(from, to);
      if (forward > 0 && forward >= weight(to, from)) successors.set(from, [...(successors.get(from) ?? []), to]);
    }
  }

  const parts = components(ids, successors);
  const partOf = new Map<string, number>();
  parts.forEach((part, index) => part.forEach((id) => partOf.set(id, index)));
  const below = new Map<number, Set<number>>();
  parts.forEach((_, index) => below.set(index, new Set()));
  for (const [from, list] of successors) {
    for (const to of list) if (partOf.get(from) !== partOf.get(to)) below.get(partOf.get(from)!)!.add(partOf.get(to)!);
  }

  // longest path from the parts nobody uses: Kahn's order over the condensed graph
  const incoming = new Map<number, number>(parts.map((_, index) => [index, 0]));
  for (const targets of below.values()) for (const target of targets) incoming.set(target, (incoming.get(target) ?? 0) + 1);
  const layer = new Map<number, number>(parts.map((_, index) => [index, 0]));
  const queue = [...incoming].filter(([, count]) => count === 0).map(([part]) => part);
  while (queue.length > 0) {
    const part = queue.shift()!;
    for (const target of below.get(part)!) {
      layer.set(target, Math.max(layer.get(target)!, layer.get(part)! + 1));
      incoming.set(target, incoming.get(target)! - 1);
      if (incoming.get(target) === 0) queue.push(target);
    }
  }
  return new Map(ids.map((id) => [id, layer.get(partOf.get(id)!) ?? 0] as const));
}

/**
 * Lays the blocks out as the layers of an architecture drawing: one row per layer, the layer that uses the others on
 * top, each row centred, the blocks of a row ordered so that the links between rows cross as little as possible.
 */
export function arrangeBlocks(sizes: readonly BlockSize[], uses: ReadonlyMap<string, number>, gap: number): BlockArrangement {
  const ids = sizes.map((block) => block.id);
  const layers = layerProjects(ids, uses);
  const rowCount = Math.max(0, ...layers.values()) + 1;
  const rows: string[][] = Array.from({ length: rowCount }, () => []);
  for (const block of [...sizes].sort((a, b) => b.width * b.height - a.width * a.height || a.id.localeCompare(b.id))) rows[layers.get(block.id)!].push(block.id);

  const related = new Map<string, Map<string, number>>();
  for (const [key, value] of uses) {
    const [from, to] = key.split('\u0000');
    for (const [a, b] of [[from, to], [to, from]]) {
      const list = related.get(a) ?? new Map<string, number>();
      list.set(b, (list.get(b) ?? 0) + value);
      related.set(a, list);
    }
  }
  const order = new Map<string, number>();
  const indexRows = (): void => rows.forEach((row) => row.forEach((id, index) => order.set(id, index / Math.max(1, row.length - 1))));
  indexRows();
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const down = sweep % 2 === 0;
    const sequence = down ? rows.map((_, index) => index) : rows.map((_, index) => rows.length - 1 - index);
    for (const row of sequence) {
      const centre = (id: string): number => {
        let total = 0;
        let sum = 0;
        for (const [other, weight] of related.get(id) ?? []) {
          const otherLayer = layers.get(other)!;
          if (otherLayer === row || (down ? otherLayer > row : otherLayer < row)) continue;
          total += weight;
          sum += weight * (order.get(other) ?? 0.5);
        }
        return total === 0 ? (order.get(id) ?? 0.5) : sum / total;
      };
      rows[row].sort((a, b) => centre(a) - centre(b) || a.localeCompare(b));
      indexRows();
    }
  }

  const size = new Map(sizes.map((block) => [block.id, block] as const));
  // a layer with many blocks is wrapped into several lines, so that the drawing stays about as wide as it is high
  const area = sizes.reduce((sum, block) => sum + (block.width + gap) * (block.height + gap), 0);
  const limit = Math.max(...sizes.map((block) => block.width), Math.sqrt(area * TARGET_ASPECT));
  const lines = rows.flatMap((row) => {
    const wrapped: string[][] = [];
    let width = 0;
    for (const id of row) {
      const next = size.get(id)!.width;
      if (wrapped.length === 0 || width + gap + next > limit) {
        wrapped.push([id]);
        width = next;
      } else {
        wrapped[wrapped.length - 1].push(id);
        width += gap + next;
      }
    }
    return wrapped;
  });
  const heights = lines.map((line) => Math.max(0, ...line.map((id) => size.get(id)!.height)));
  const total = heights.reduce((sum, height) => sum + height, 0) + gap * Math.max(0, lines.length - 1);
  const centers = new Map<string, Point>();
  const slack = new Map<string, number>();
  let top = total / 2;
  lines.forEach((line, index) => {
    const span = line.reduce((sum, id) => sum + size.get(id)!.width, 0) + gap * Math.max(0, line.length - 1);
    let left = -span / 2;
    for (const id of line) {
      const { width } = size.get(id)!;
      centers.set(id, { x: left + width / 2, y: top - heights[index] / 2, z: 0 });
      slack.set(id, (heights[index] - size.get(id)!.height) / 2);
      left += width + gap;
    }
    top -= heights[index] + gap;
  });
  return { layers, centers, slack };
}
