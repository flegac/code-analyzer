/** The folders of a code base as boxes in layers, and the imports between their files added up into arrows. */

import type { CodeGraph } from '../graph/code-graph';
import { arrangeLayers, components } from '../projects/project-arrange';
import { sourceFilesOf } from './sources';

export interface Sources {
  files: readonly string[];
  /** One entry per pair of files: the first imports the second. */
  imports: readonly (readonly [string, string])[];
}

export interface ArchBox {
  /** The path of the folder or of the file. */
  id: string;
  name: string;
  folder: boolean;
  open: boolean;
  /** The files it holds. */
  count: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ArchArrow {
  from: string;
  to: string;
  imports: readonly (readonly [string, string])[];
  /** Part of a cycle, and going against the layers. */
  cycle: boolean;
}

export interface Architecture {
  boxes: readonly ArchBox[];
  arrows: readonly ArchArrow[];
  width: number;
  height: number;
}

const BOX_HEIGHT = 56;
const LEAST_WIDTH = 150;
const CHAR_WIDTH = 9;
const GAP = 70;
const PADDING = 24;
const TITLE = 34;
/** Folders are opened at the start until about this many boxes show. */
const ENOUGH_BOXES = 6;
const TOO_MANY_BOXES = 16;

/** The files of the code and what each imports. */
export function sourcesOf(graph: CodeGraph, skip: ReadonlySet<string> = new Set()): Sources {
  const { files, fileOf } = sourceFilesOf(graph, skip);
  const imports = new Map<string, readonly [string, string]>();
  for (const edge of graph.edges) {
    if (edge.kind !== 'imports' || skip.has(edge.source) || skip.has(edge.target)) continue;
    const [from, to] = [fileOf(edge.source), fileOf(edge.target)];
    if (from && to && from !== to) imports.set(`${from}\u0000${to}`, [from, to]);
  }
  return { files, imports: [...imports.values()] };
}

export interface Folder {
  id: string;
  name: string;
  folders: Folder[];
  files: string[];
  count: number;
}

/** The tree of the folders; a folder holding one folder and nothing else is one with it. */
export function treeOf(files: readonly string[]): Folder {
  const root: Folder = { id: '', name: '', folders: [], files: [], count: 0 };
  for (const file of files) {
    const parts = file.split('/');
    let at = root;
    at.count++;
    for (let depth = 0; depth < parts.length - 1; depth++) {
      const id = parts.slice(0, depth + 1).join('/');
      let next = at.folders.find((folder) => folder.id === id);
      if (!next) at.folders.push((next = { id, name: parts[depth], folders: [], files: [], count: 0 }));
      at = next;
      at.count++;
    }
    at.files.push(file);
  }
  const joined = (folder: Folder): Folder => {
    let at = folder;
    let name = folder.name;
    while (at.files.length === 0 && at.folders.length === 1) {
      at = at.folders[0];
      name = name ? `${name}/${at.name}` : at.name;
    }
    return { ...at, name, folders: at.folders.map(joined) };
  };
  return joined(root);
}

/** The folders open at first: the biggest one after the other, until enough boxes show, none that would show too many. */
export function initiallyOpen(files: readonly string[]): Set<string> {
  const open = new Set<string>();
  const root = treeOf(files);
  const closed = [...root.folders];
  let shown = closed.length + root.files.length;
  while (shown < ENOUGH_BOXES) {
    closed.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
    const at = closed.findIndex((folder) => shown + folder.folders.length + folder.files.length - 1 <= TOO_MANY_BOXES);
    if (at < 0) break;
    const [folder] = closed.splice(at, 1);
    open.add(folder.id);
    closed.push(...folder.folders);
    shown += folder.folders.length + folder.files.length - 1;
  }
  return open;
}

interface Laid {
  box: ArchBox;
  /** The boxes inside, placed from the top left corner of this one. */
  inside: Laid[];
}

const leaf = (id: string, name: string, folder: boolean, count: number): Laid => ({
  box: { id, name, folder, open: false, count, x: 0, y: 0, width: Math.max(LEAST_WIDTH, (name.length + (folder ? 6 : 0)) * CHAR_WIDTH + 40), height: BOX_HEIGHT },
  inside: [],
});

/** Places the content of a folder in layers, the ones that import on top; returns it with the room it takes. */
function arranged(folder: Folder, open: ReadonlySet<string>, sources: Sources): { inside: Laid[]; width: number; height: number } {
  const inside: Laid[] = [
    ...folder.folders.map((child) => {
      if (!open.has(child.id)) return leaf(child.id, child.name, true, child.count);
      const content = arranged(child, open, sources);
      const titled = leaf(child.id, child.name, true, child.count).box;
      return {
        box: { ...titled, open: true, width: Math.max(titled.width, content.width + 2 * PADDING), height: content.height + TITLE + 2 * PADDING },
        inside: content.inside,
      };
    }),
    ...folder.files.map((file) => leaf(file, file.slice(file.lastIndexOf('/') + 1), false, 1)),
  ];
  if (inside.length === 0) return { inside, width: 0, height: 0 };

  const childOf = (file: string): string | undefined => inside.find(({ box }) => file === box.id || file.startsWith(`${box.id}/`))?.box.id;
  const uses = new Map<string, number>();
  for (const [from, to] of sources.imports) {
    const [a, b] = [childOf(from), childOf(to)];
    if (a && b && a !== b) uses.set(`${a}\u0000${b}`, (uses.get(`${a}\u0000${b}`) ?? 0) + 1);
  }
  const { centers } = arrangeLayers(inside.map(({ box }) => box), uses, GAP);
  // the arrangement counts upwards, the drawing downwards
  const corners = inside.map(({ box }) => ({ x: centers.get(box.id)!.x - box.width / 2, y: -centers.get(box.id)!.y - box.height / 2 }));
  const left = Math.min(...corners.map((corner) => corner.x));
  const top = Math.min(...corners.map((corner) => corner.y));
  inside.forEach(({ box }, index) => Object.assign(box, { x: corners[index].x - left, y: corners[index].y - top }));
  return {
    inside,
    width: Math.max(...inside.map(({ box }) => box.x + box.width)),
    height: Math.max(...inside.map(({ box }) => box.y + box.height)),
  };
}

export function architectureOf(sources: Sources, open: ReadonlySet<string>): Architecture {
  const { inside, width, height } = arranged(treeOf(sources.files), open, sources);
  const boxes: ArchBox[] = [];
  const place = (laid: Laid[], x: number, y: number): void => {
    for (const { box, inside } of laid) {
      const placed = { ...box, x: box.x + x, y: box.y + y };
      boxes.push(placed);
      place(inside, placed.x + PADDING, placed.y + TITLE + PADDING);
    }
  };
  place(inside, 0, 0);

  // each file is stood for by the closed box that holds it, or by its own
  const shown = boxes.filter((box) => !box.open);
  const standIn = new Map(sources.files.map((file) => [file, shown.find((box) => file === box.id || file.startsWith(`${box.id}/`))?.id] as const));
  const arrows = new Map<string, { from: string; to: string; imports: (readonly [string, string])[] }>();
  for (const pair of sources.imports) {
    const [from, to] = [standIn.get(pair[0]), standIn.get(pair[1])];
    if (!from || !to || from === to) continue;
    const key = `${from}\u0000${to}`;
    const arrow = arrows.get(key) ?? { from, to, imports: [] };
    arrow.imports.push(pair);
    arrows.set(key, arrow);
  }
  const successors = new Map<string, string[]>();
  for (const { from, to } of arrows.values()) successors.set(from, [...(successors.get(from) ?? []), to]);
  const partOf = new Map(components(shown.map((box) => box.id), successors).flatMap((part, index) => part.map((id) => [id, index] as const)));
  const at = new Map(boxes.map((box) => [box.id, box] as const));
  return {
    boxes,
    arrows: [...arrows.values()].map((arrow) => ({
      ...arrow,
      cycle: partOf.get(arrow.from) === partOf.get(arrow.to) && at.get(arrow.to)!.y < at.get(arrow.from)!.y + at.get(arrow.from)!.height,
    })),
    width,
    height,
  };
}
