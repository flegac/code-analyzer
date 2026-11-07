import type { ShownFinding } from './report';
import { subjectLabel } from './subject-label';

/** The findings of a rule shown at first, and each time more are asked for. */
export const PAGE = 100;

export interface ErrorFilter {
  nodes: boolean;
  links: boolean;
  words: string;
}

export type ErrorRow =
  | { type: 'group'; key: string; code: string; title: string; count: number; worst: number; open: boolean }
  | { type: 'item'; key: string; code: string; finding: ShownFinding }
  | { type: 'more'; key: string; code: string; left: number };

export const groupKey = (code: string): string => `group:${code}`;

const matches = (finding: ShownFinding, filter: ErrorFilter): boolean => {
  if (finding.subject.kind === 'node' ? !filter.nodes : !filter.links) return false;
  const text = `${finding.code} ${finding.title} ${subjectLabel(finding.subject)} ${finding.message}`.toLowerCase();
  return filter.words
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
};

/**
 * The findings as the rows of a list: a row per rule, the worst first, and under the rules that are open the findings
 * about nodes and links, heaviest first, `PAGE` at a time (`shown` says how many more a rule has been asked for).
 * `findings` come heaviest first.
 */
export function errorRows(findings: readonly ShownFinding[], filter: ErrorFilter, open: ReadonlySet<string>, shown: ReadonlyMap<string, number>): ErrorRow[] {
  const groups = new Map<string, { title: string; items: { finding: ShownFinding; index: number }[] }>();
  findings.forEach((finding, index) => {
    if (!matches(finding, filter)) return;
    const group = groups.get(finding.code) ?? groups.set(finding.code, { title: finding.title, items: [] }).get(finding.code)!;
    group.items.push({ finding, index });
  });

  const rows: ErrorRow[] = [];
  for (const [code, { title, items }] of groups) {
    const key = groupKey(code);
    const isOpen = open.has(key);
    rows.push({ type: 'group', key, code, title, count: items.length, worst: items[0].finding.weight, open: isOpen });
    if (!isOpen) continue;
    const limit = PAGE + (shown.get(code) ?? 0);
    for (const { finding, index } of items.slice(0, limit)) rows.push({ type: 'item', key: `item:${index}`, code, finding });
    if (items.length > limit) rows.push({ type: 'more', key: `more:${code}`, code, left: items.length - limit });
  }
  return rows;
}
