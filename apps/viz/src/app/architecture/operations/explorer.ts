/** The tree the code is browsed in beside its drawing, and where the usages of an element stand on that drawing. */

import { type ArchBox, type Folder, treeOf } from './architecture';
import type { Element, Followed } from './follow';
import type { ModuleInterface } from './module-interface';
import { baseName, isWithin, type SourceFiles } from './sources';

export interface Row {
  id: string;
  name: string;
  kind: Element['kind'] | 'folder' | 'file';
  depth: number;
  expandable: boolean;
  expanded: boolean;
}

/** The rows shown: folders, their files, the elements of a file and the members of an element, as far as expanded. */
export function rowsOf(sources: SourceFiles, elements: readonly Element[], expanded: ReadonlySet<string>): Row[] {
  const known = new Set(elements.map((one) => one.id));
  const inside = new Map<string, Element[]>();
  for (const one of elements) {
    const parent = sources.byId.get(one.id)?.parent;
    const under = parent && known.has(parent) ? parent : one.file;
    inside.set(under, [...(inside.get(under) ?? []), one]);
  }
  const rows: Row[] = [];
  const add = (id: string, name: string, kind: Row['kind'], depth: number, expandable: boolean): boolean => {
    const open = expandable && expanded.has(id);
    rows.push({ id, name, kind, depth, expandable, expanded: open });
    return open;
  };
  const members = (under: string, depth: number): void => {
    for (const one of inside.get(under) ?? []) {
      // a member is shown under its type: the name of the type is not repeated
      const name = depth > 0 ? one.name.slice(one.name.lastIndexOf('.') + 1) : one.name;
      if (add(one.id, name, one.kind, depth, inside.has(one.id))) members(one.id, depth + 1);
    }
  };
  const folder = (at: Folder, depth: number): void => {
    for (const child of at.folders) if (add(child.id, child.name, 'folder', depth, true)) folder(child, depth + 1);
    for (const file of at.files) if (add(file, baseName(file), 'file', depth, inside.has(file))) members(file, depth + 1);
  };
  folder(treeOf(sources.files), 0);
  return rows;
}

export interface Mark {
  center: boolean;
  /** Elements of the box on each side of the one followed. */
  before: number;
  after: number;
}

/** What is shown on the drawing: the files of the thing looked at, and those on each side of it. */
export interface Marked {
  /** The files of the thing looked at. */
  centerFiles: readonly string[];
  before: readonly string[];
  after: readonly string[];
}

export const markedUsages = (followed: Followed): Marked => ({
  centerFiles: [followed.center.file],
  before: followed.before.flat().map((one) => one.file),
  after: followed.after.flat().map((one) => one.file),
});

/** A folder: what uses it on one side, what it needs on the other; only the neighbour picked, when one is. */
export const markedInterface = (files: readonly string[], module: string, reading: ModuleInterface, neighbour: string | null): Marked => {
  const within = (sides: ModuleInterface['usedBy']): string[] => sides.filter((side) => neighbour === null || side.id === neighbour).flatMap((side) => side.files);
  return { centerFiles: files.filter((file) => isWithin(file, module)), before: within(reading.usedBy), after: within(reading.dependsOn) };
};

/** The boxes of the drawing holding what is marked: a closed folder stands for what it holds. */
export function marksOf(boxes: readonly ArchBox[], marked: Marked): Map<string, Mark> {
  const shown = boxes.filter((box) => !box.open);
  const marks = new Map<string, Mark>();
  const at = (box: ArchBox): Mark => {
    const mark = marks.get(box.id) ?? { center: false, before: 0, after: 0 };
    marks.set(box.id, mark);
    return mark;
  };
  const holding = (file: string): ArchBox | undefined => shown.find((box) => isWithin(file, box.id));
  for (const file of marked.centerFiles) {
    const box = holding(file);
    if (box) at(box).center = true;
  }
  for (const side of ['before', 'after'] as const) {
    for (const file of marked[side]) {
      const box = holding(file);
      if (box) at(box)[side]++;
    }
  }
  return marks;
}
