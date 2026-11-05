import { type Digest, type DigestFinding, type DigestNode, type DigestRule, LEVELS, type Level } from './digest';

/** What the viewer keeps of the problems: the level, the notions and rules, a word to look for, and how long the lists are. */
export interface ReportFilter {
  minLevel: Level;
  /** Notions kept; none listed means all. */
  notions: readonly string[];
  /** Rules kept (by code); none listed means all. */
  codes: readonly string[];
  /** Kept when it is in the subject, the place, the code or the message of a finding. */
  text: string;
  /** Rows in the rankings. */
  top: number;
  /** Findings listed under each rule. */
  perRule: number;
}

export const DEFAULT_REPORT_FILTER: ReportFilter = { minLevel: 'low', notions: [], codes: [], text: '', top: 25, perRule: 8 };

export interface SubjectRow {
  rank: number;
  weight: number;
  label: string;
  where: string;
  /** For a node: how many nodes use it and how many it uses. */
  usedBy?: number;
  uses?: number;
  codes: string[];
}

export interface FileRow {
  file: string;
  subjects: number;
  total: number;
  worst: number;
  codes: string[];
}

export interface RuleRow extends DigestRule {
  /** Findings of the rule that the filter keeps, among those the digest holds. */
  shown: number;
}

/** A node that takes part in a problem, written so that it can be found and understood. */
export interface InvolvedRow {
  label: string;
  kind: string;
  where: string;
  role: string;
}

export interface FindingRow {
  weight: number;
  level: Level;
  subject: string;
  kind: string;
  where: string;
  message: string;
  involves: InvolvedRow[];
}

export interface RuleSection {
  rule: RuleRow;
  findings: FindingRow[];
  more: number;
}

export interface ReportModel {
  header: { project: string; revision?: string; parsed: string; languages: string[]; audited: { nodes: number; links: number }; notions: string[] };
  /** Findings kept, and findings the digest holds. */
  shown: number;
  total: number;
  severity: { level: Level; count: number }[];
  rules: RuleRow[];
  nodes: SubjectRow[];
  links: SubjectRow[];
  files: FileRow[];
  sections: RuleSection[];
}

/** Findings add up so that no weight passes 1: two of 0.5 make 0.75. */
export const combined = (weights: Iterable<number>): number => 1 - [...weights].reduce((rest, weight) => rest * (1 - Math.min(1, Math.max(0, weight))), 1);

const levelIndex = (level: Level): number => LEVELS.indexOf(level);

export function placeOf(node: DigestNode | undefined): string {
  if (!node?.file) return '-';
  if (node.line === undefined) return node.file;
  return node.endLine !== undefined && node.endLine > node.line ? `${node.file}:${node.line}-${node.endLine}` : `${node.file}:${node.line}`;
}

const labelOf = (finding: DigestFinding): string =>
  finding.subject.kind === 'node' ? finding.subject.id : `${finding.subject.source} -> ${finding.subject.target} (${finding.subject.edge})`;
const anchorOf = (finding: DigestFinding): string => (finding.subject.kind === 'node' ? finding.subject.id : finding.subject.source);

/** The findings the filter keeps. */
export function filterFindings(digest: Digest, filter: ReportFilter): DigestFinding[] {
  const text = filter.text.trim().toLowerCase();
  return digest.findings.filter((finding) => {
    if (levelIndex(finding.level) < levelIndex(filter.minLevel)) return false;
    if (filter.notions.length > 0 && !filter.notions.includes(finding.notion)) return false;
    if (filter.codes.length > 0 && !filter.codes.includes(finding.code)) return false;
    if (text === '') return true;
    const haystack = [labelOf(finding), placeOf(digest.nodes[anchorOf(finding)]), finding.code, finding.message].join('\n').toLowerCase();
    return haystack.includes(text);
  });
}

const rowOf = (digest: Digest, finding: DigestFinding): FindingRow => {
  const anchor = digest.nodes[anchorOf(finding)];
  return {
    weight: finding.weight,
    level: finding.level,
    subject: labelOf(finding),
    kind: anchor?.kind ?? '-',
    where: placeOf(anchor),
    message: finding.message,
    involves: (finding.involves ?? []).map((involved) => ({ label: involved.id, kind: digest.nodes[involved.id]?.kind ?? '-', where: placeOf(digest.nodes[involved.id]), role: involved.role })),
  };
};

interface Subject {
  kind: 'node' | 'link';
  label: string;
  anchor: string;
  weights: number[];
  codes: Set<string>;
}

/** Ranks, groups and cuts the findings the filter keeps, ready to be laid out. */
export function buildReport(digest: Digest, filter: ReportFilter): ReportModel {
  const kept = filterFindings(digest, filter);

  const severity = [...LEVELS].reverse().map((level) => ({ level, count: kept.filter((finding) => finding.level === level).length }));

  const shownBy = new Map<string, number>();
  for (const finding of kept) shownBy.set(finding.code, (shownBy.get(finding.code) ?? 0) + 1);
  const rules: RuleRow[] = digest.rules.filter((rule) => (shownBy.get(rule.code) ?? 0) > 0).map((rule) => ({ ...rule, shown: shownBy.get(rule.code) ?? 0 }));

  const subjects = new Map<string, Subject>();
  for (const finding of kept) {
    const label = labelOf(finding);
    const key = `${finding.subject.kind}\u0000${label}`;
    const subject = subjects.get(key) ?? { kind: finding.subject.kind, label, anchor: anchorOf(finding), weights: [], codes: new Set<string>() };
    subject.weights.push(finding.weight);
    subject.codes.add(finding.code);
    subjects.set(key, subject);
  }
  const ranked = [...subjects.values()]
    .map((subject) => ({ subject, weight: combined(subject.weights) }))
    .sort((a, b) => b.weight - a.weight || a.subject.label.localeCompare(b.subject.label));
  const rows = (kind: 'node' | 'link'): SubjectRow[] =>
    ranked
      .filter(({ subject }) => subject.kind === kind)
      .slice(0, filter.top)
      .map(({ subject, weight }, index) => {
        const node = digest.nodes[subject.anchor];
        return {
          rank: index + 1,
          weight,
          label: subject.label,
          where: placeOf(node),
          ...(kind === 'node' ? { usedBy: node?.usedBy ?? 0, uses: node?.uses ?? 0 } : {}),
          codes: [...subject.codes].sort(),
        };
      });

  const perFile = new Map<string, { subjects: number; total: number; worst: number; codes: Set<string> }>();
  for (const { subject, weight } of ranked) {
    const file = digest.nodes[subject.anchor]?.file;
    if (!file) continue;
    const entry = perFile.get(file) ?? { subjects: 0, total: 0, worst: 0, codes: new Set<string>() };
    entry.subjects += 1;
    entry.total += weight;
    entry.worst = Math.max(entry.worst, weight);
    subject.codes.forEach((code) => entry.codes.add(code));
    perFile.set(file, entry);
  }
  const files: FileRow[] = [...perFile]
    .map(([file, entry]) => ({ file, subjects: entry.subjects, total: entry.total, worst: entry.worst, codes: [...entry.codes].sort() }))
    .sort((a, b) => b.total - a.total || a.file.localeCompare(b.file))
    .slice(0, filter.top);

  const sections: RuleSection[] = rules.map((rule) => {
    const all = kept.filter((finding) => finding.code === rule.code);
    // the links of a rule that also finds nodes only mark them in the viewer: the node finding says it all
    const mine = all.some((finding) => finding.subject.kind === 'node') ? all.filter((finding) => finding.subject.kind === 'node') : all;
    return {
      rule,
      findings: mine.slice(0, filter.perRule).map((finding) => rowOf(digest, finding)),
      more: Math.max(0, mine.length - filter.perRule),
    };
  });

  return {
    header: { project: digest.project.name, revision: digest.project.revision, parsed: digest.project.generatedAt, languages: digest.project.languages, audited: digest.audited, notions: digest.notions },
    shown: kept.length,
    total: digest.findings.length,
    severity,
    rules,
    nodes: rows('node'),
    links: rows('link'),
    files,
    sections,
  };
}
