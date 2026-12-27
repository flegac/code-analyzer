/** What a cluster holds, laid flat: a card for each thing directly inside it, and one kind of relation between them. */

import type { CodeGraph } from '../../graph/model/code-graph';
import { arrangeLayers } from '../../layout/clusters/spheres/project-arrange';
import { baseName, type SourceFiles, sourcesOfImports, usesOf } from './sources';

export const RELATIONS = [
  { id: 'all', label: 'All uses' },
  { id: 'calls', label: 'Calls' },
  { id: 'reads', label: 'Reads' },
  { id: 'writes', label: 'Writes' },
  { id: 'type_of', label: 'Types' },
  { id: 'extends', label: 'Extends' },
  { id: 'implements', label: 'Implements' },
  { id: 'imports', label: 'Imports' },
] as const;

export type Relation = (typeof RELATIONS)[number]['id'];

/** A step of the way from the outermost cluster down to an element. */
export interface FlatStep {
  id: string;
  kind: 'cluster' | 'node';
}

export interface FlatCard {
  id: string;
  /** A cluster inside, an element, or a file when the relation is the imports. */
  kind: 'cluster' | 'node' | 'file';
  name: string;
  lines: readonly string[];
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlatLink {
  from: string;
  to: string;
  count: number;
}

export interface FlatView {
  cards: readonly FlatCard[];
  links: readonly FlatLink[];
  /** How many links each relation would draw. */
  counts: ReadonlyMap<Relation, number>;
  width: number;
  height: number;
}

export const CARD = { title: 30, line: 18, char: 8, pad: 12, lines: 14, gap: 60 } as const;

interface Draft {
  id: string;
  kind: FlatCard['kind'];
  name: string;
  lines: string[];
}

type Links = Map<string, FlatLink>;

const add = (links: Links, from: string | undefined, to: string | undefined): void => {
  if (from === undefined || to === undefined || from === to) return;
  const key = `${from}\u0000${to}`;
  const link = links.get(key);
  if (link) link.count++;
  else links.set(key, { from, to, count: 1 });
};

/**
 * The cards of what `holder` directly holds, in layers (what uses above what is used). `paths` go from the outermost
 * cluster to an element. With the imports the cards are the files, the only things that import.
 */
export function flatViewOf(graph: CodeGraph, files: SourceFiles, paths: readonly (readonly FlatStep[])[], holder: string, relation: Relation, nameOf: (cluster: string) => string): FlatView {
  const name = (id: string): string => files.byId.get(id)?.name ?? id;
  const inside = paths.flatMap((path) => {
    const level = path.findIndex((step) => step.kind === 'cluster' && step.id === holder);
    return level < 0 ? [] : [{ leaf: path.at(-1)!.id, child: path[level + 1] }];
  });

  const cards = new Map<string, Draft>();
  const fileCards = new Map<string, Draft>();
  const cardOf = new Map<string, string>();
  for (const { leaf, child } of inside) {
    const cluster = child.kind === 'cluster';
    let card = cards.get(child.id);
    if (!card) cards.set(child.id, (card = { id: child.id, kind: child.kind, name: cluster ? nameOf(child.id) : name(child.id), lines: [] }));
    if (cluster) card.lines.push(name(leaf));
    cardOf.set(leaf, child.id);
    const file = files.fileOf(leaf);
    if (file === undefined) continue;
    let held = fileCards.get(file);
    if (!held) fileCards.set(file, (held = { id: file, kind: 'file', name: baseName(file), lines: [] }));
    held.lines.push(name(leaf));
  }
  // an element lists its members
  for (const node of graph.nodes) {
    const card = node.parent ? cards.get(node.parent) : undefined;
    if (card?.kind === 'node') card.lines.push(node.name ?? node.id);
  }

  /** The card a node is in: its own, or that of the closest thing holding it. */
  const owner = (id: string): string | undefined => {
    for (let at: string | null | undefined = id, depth = 0; at && depth < 20; at = files.byId.get(at)?.parent, depth++) {
      const card = cardOf.get(at);
      if (card !== undefined) return card;
    }
    return undefined;
  };
  const byRelation = new Map<Relation, Links>(RELATIONS.map((one) => [one.id, new Map()]));
  for (const edge of usesOf(graph, files)) {
    const [from, to] = [owner(edge.source), owner(edge.target)];
    add(byRelation.get('all')!, from, to);
    const kind = byRelation.get(edge.kind as Relation);
    if (kind) add(kind, from, to);
  }
  const known = (file: string): string | undefined => (fileCards.has(file) ? file : undefined);
  for (const [from, to] of sourcesOfImports(graph, files)) add(byRelation.get('imports')!, known(from), known(to));

  const drafts = [...(relation === 'imports' ? fileCards : cards).values()];
  const links = [...byRelation.get(relation)!.values()];
  const sized = drafts.map((draft) => {
    const lines = draft.lines.length > CARD.lines ? [...draft.lines.slice(0, CARD.lines), `+ ${draft.lines.length - CARD.lines} more`] : draft.lines;
    const widest = Math.max(draft.name.length + 2, ...lines.map((line) => line.length));
    return { ...draft, lines, width: widest * CARD.char + 2 * CARD.pad, height: CARD.title + lines.length * CARD.line + (lines.length > 0 ? CARD.pad : 0) };
  });
  const counts = new Map([...byRelation].map(([id, found]) => [id, found.size] as const));
  if (sized.length === 0) return { cards: [], links: [], counts, width: 0, height: 0 };
  const { centers } = arrangeLayers(sized, new Map(links.map((link) => [`${link.from}\u0000${link.to}`, link.count])), CARD.gap);
  // the layers are laid out with y going up, the drawing has it going down
  const corners = sized.map((card) => ({ ...card, x: centers.get(card.id)!.x - card.width / 2, y: -centers.get(card.id)!.y - card.height / 2 }));
  const [left, top] = [Math.min(...corners.map((card) => card.x)), Math.min(...corners.map((card) => card.y))];
  const placed = corners.map((card) => ({ ...card, x: card.x - left, y: card.y - top }));
  return {
    cards: placed,
    links,
    counts,
    width: Math.max(...placed.map((card) => card.x + card.width)),
    height: Math.max(...placed.map((card) => card.y + card.height)),
  };
}
