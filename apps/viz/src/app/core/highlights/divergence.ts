/** Where the code is stored against where its uses would group it: each usage group has a home folder, or none. */

import type { MeasuredNodes, Measured } from './measures';

export interface Member {
  id: string;
  name: string;
  file: string;
  /** The group its uses put it in. */
  group: string;
  project: string;
}

export interface UsageGroup {
  id: string;
  /** The folder holding most of it, null when it is spread over folders. */
  home: string | null;
  size: number;
  /** Its members stored outside its home; all of them when it has none. */
  away: readonly Member[];
}

export interface Divergence {
  /** The groups that differ from the folders, the most members away first. */
  groups: readonly UsageGroup[];
  agreeing: number;
  total: number;
  nodes: MeasuredNodes;
}

/** A home holds more than this share of its group. */
const MOST = 0.5;
const AGREES = 0;
const SPREAD = 0.5;
const AWAY = 1;

const foldersAbove = (file: string): string[] => file.split('/').slice(0, -1).map((_, depth, parts) => parts.slice(0, depth + 1).join('/'));

/** The deepest folder holding more than `share` of the files; '' when none does. */
function deepestHolding(files: readonly string[], share: number): string {
  const counts = new Map<string, number>();
  for (const file of files) for (const folder of foldersAbove(file)) counts.set(folder, (counts.get(folder) ?? 0) + 1);
  let best = '';
  for (const [folder, count] of counts) if (count > share * files.length && folder.length > best.length) best = folder;
  return best;
}

function groupedBy<K>(members: readonly Member[], key: (member: Member) => K): Map<K, Member[]> {
  const found = new Map<K, Member[]>();
  for (const member of members) found.set(key(member), [...(found.get(key(member)) ?? []), member]);
  return found;
}

export function divergenceOf(members: readonly Member[]): Divergence {
  // the folder all of a project is in says nothing: a group whose home is that one has none
  const roots = new Map([...groupedBy(members, (member) => member.project)].map(([project, own]) => {
    let root = foldersAbove(own[0].file);
    for (const { file } of own) {
      const folders = new Set(foldersAbove(file));
      root = root.filter((folder) => folders.has(folder));
    }
    return [project, root.at(-1) ?? ''] as const;
  }));
  const nodes = new Map<string, Measured>();
  const groups: UsageGroup[] = [];
  for (const [id, own] of groupedBy(members, (member) => member.group)) {
    const deepest = deepestHolding(own.map((member) => member.file), MOST);
    const home = deepest.length > roots.get(own[0].project)!.length ? deepest : null;
    const away = home === null ? own : own.filter((member) => !member.file.startsWith(`${home}/`));
    for (const member of own) {
      nodes.set(member.id, home === null
        ? { weight: SPREAD, text: 'what it is used with is spread over folders' }
        : member.file.startsWith(`${home}/`)
          ? { weight: AGREES, text: `stored with what it is used with, in ${home}` }
          : { weight: AWAY, text: `used with the code of ${home}, stored elsewhere` });
    }
    if (away.length > 0) groups.push({ id, home, size: own.length, away: [...away].sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name)) });
  }
  // the groups with a home first: those say what to move where
  groups.sort((a, b) => Number(a.home === null) - Number(b.home === null) || b.away.length - a.away.length || a.id.localeCompare(b.id));
  return { groups, agreeing: members.length - groups.reduce((sum, group) => sum + group.away.length, 0), total: members.length, nodes };
}

/** The share of what is stored elsewhere from which a whole part reads as differing. */
const DIFFERING = 0.4;

/** Where a part stands from what agrees (0) to what differs (1): a few elements away are not lost among the others. */
export const partWeight = (weights: readonly number[]): number =>
  weights.length === 0 ? 0 : Math.min(1, weights.reduce((sum, weight) => sum + weight, 0) / weights.length / DIFFERING);
