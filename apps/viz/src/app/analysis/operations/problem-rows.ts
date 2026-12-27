import { type Level, type ShownFinding, type Subject } from './report';
import { subjectEnds, subjectLabel } from './subject-label';

/** The findings of a group shown at first, and each time more are asked for. */
export const PAGE = 100;

export type GroupBy = 'rule' | 'file' | 'none';

export const GROUP_BYS: readonly { id: GroupBy; label: string }[] = [
  { id: 'rule', label: 'Group by rule' },
  { id: 'file', label: 'Group by file' },
  { id: 'none', label: 'No grouping' },
];

export interface ProblemFilter {
  levels: ReadonlySet<Level>;
  nodes: boolean;
  links: boolean;
  words: string;
}

export type ProblemRow =
  | { type: 'group'; key: string; label: string; count: number; worst: number; open: boolean; subjects: Subject[] }
  | { type: 'item'; key: string; finding: ShownFinding }
  | { type: 'more'; key: string; group: string; left: number };

const ALL = 'all';

export const groupKey = (group: string): string => `group:${group}`;

/** The file a node stands in: what comes before `::` in its id, or the id of a file or folder itself. */
export const fileOf = (id: string): string => id.split('::')[0];

/** The files a finding is about: the one of its node, or those of the two ends of its link. */
const filesOf = (finding: ShownFinding): string[] => [...new Set(subjectEnds(finding.subject).map(fileOf))];

const matches = (finding: ShownFinding, filter: ProblemFilter): boolean => {
  if (!filter.levels.has(finding.level)) return false;
  if (finding.subject.kind === 'node' ? !filter.nodes : !filter.links) return false;
  const text = `${finding.code} ${finding.title} ${subjectLabel(finding.subject)} ${finding.message}`.toLowerCase();
  return filter.words
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

const groupsOf = (finding: ShownFinding, by: GroupBy): string[] => {
  if (by === 'rule') return [`${finding.code} · ${finding.title}`];
  if (by === 'file') return filesOf(finding);
  return [ALL];
};

/**
 * The findings as the rows of a list, `findings` coming heaviest first: with a grouping, a row per rule or per file,
 * the one with the heaviest finding first, and under the groups that are open their findings, heaviest first, `PAGE` at
 * a time (`shown` says how many more a group has been asked for). Without one, the findings alone.
 */
export function problemRows(findings: readonly ShownFinding[], by: GroupBy, filter: ProblemFilter, open: ReadonlySet<string>, shown: ReadonlyMap<string, number>): ProblemRow[] {
  const groups = new Map<string, { finding: ShownFinding; index: number }[]>();
  findings.forEach((finding, index) => {
    if (!matches(finding, filter)) return;
    for (const group of groupsOf(finding, by)) {
      const items = groups.get(group) ?? groups.set(group, []).get(group)!;
      items.push({ finding, index });
    }
  });

  const rows: ProblemRow[] = [];
  for (const [group, items] of groups) {
    const key = groupKey(group);
    const isOpen = by === 'none' || open.has(key);
    if (by !== 'none') rows.push({ type: 'group', key, label: group, count: items.length, worst: items[0].finding.weight, open: isOpen, subjects: items.map(({ finding }) => finding.subject) });
    if (!isOpen) continue;
    const limit = PAGE + (shown.get(group) ?? 0);
    for (const { finding, index } of items.slice(0, limit)) rows.push({ type: 'item', key: `${key}/item:${index}`, finding });
    if (items.length > limit) rows.push({ type: 'more', key: `more:${group}`, group, left: items.length - limit });
  }
  return rows;
}
