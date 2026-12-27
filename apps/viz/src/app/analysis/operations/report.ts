import { ancestorIds } from '../../graph/operations/detail-cut';
import { linkKey } from '../../graph/model/graph.model';

/**
 * The `problem-report/1` document the parser writes (`docs/problem-report-format.md`) and the view of it the viewer needs.
 * The viewer measures nothing: it shows what the audit found.
 */
export type LensId = 'data-oriented' | 'structure' | 'dead-code' | 'data-vault';
export type Level = 'low' | 'medium' | 'high' | 'critical';

export const LENS_IDS: readonly LensId[] = ['data-oriented', 'structure', 'dead-code', 'data-vault'];
export const LENS_LABELS: Readonly<Record<LensId, string>> = { 'data-oriented': 'Data oriented', structure: 'Structure', 'dead-code': 'Dead code', 'data-vault': 'Data Vault' };
/** The readings of a database's data model; the others read code. */
export const DATA_MODEL_LENSES: readonly LensId[] = ['data-vault'];
export const LEVELS: readonly Level[] = ['critical', 'high', 'medium', 'low'];

export const isLensId = (id: string | null): id is LensId => id !== null && (LENS_IDS as readonly string[]).includes(id);

/** A rule of the catalogue: what a code means. */
export interface RuleInfo {
  code: string;
  title: string;
  summary: string;
  why: string;
  weight: string;
  needs: string;
  /** How to correct what the rule finds. */
  fix?: string;
  /** When what it finds is fine. */
  ignore?: string;
  appliesTo: 'nodes' | 'links' | 'both';
}

export type Subject = { kind: 'node'; id: string } | { kind: 'link'; source: string; target: string; edge: string };

export interface Finding {
  code: string;
  /** 0.0 (correct) to 1.0 (a problem). */
  weight: number;
  level: Level;
  subject: Subject;
  message: string;
  /** The other nodes of the problem, and the part each plays. */
  involves?: { id: string; role: string }[];
}

export interface ProblemReport {
  schema: 'problem-report/1';
  lens: LensId;
  graph: { name: string; revision?: string; generatedAt: string };
  generator: { name: string; version: string };
  rules: RuleInfo[];
  /** Heaviest first. */
  findings: Finding[];
  measures: { nodes: Record<string, number>; links: { source: string; target: string; weight: number }[] };
  summary: { nodes: number; links: number; findings: number; byLevel: Partial<Record<Level, number>>; byCode: Record<string, number> };
}

export const levelOf = (weight: number): Level => (weight >= 0.75 ? 'critical' : weight >= 0.5 ? 'high' : weight >= 0.25 ? 'medium' : 'low');

/** A finding with the rule it comes from, to be shown. */
export interface ShownFinding extends Finding {
  title: string;
}

export interface NodeVerdict {
  weight: number;
  findings: readonly ShownFinding[];
  /** What a metric says of the node, when no rule is behind the weight. */
  note?: string;
}

/** The report indexed for the view: the weight of a node or link, the findings about a node, the rule of a code. */
export class ProblemIndex {
  private readonly nodeWeights: ReadonlyMap<string, number>;
  private readonly linkWeights = new Map<string, number>();
  private readonly rules = new Map<string, RuleInfo>();
  private readonly byNode = new Map<string, ShownFinding[]>();
  /** The heaviest weight inside each folder, file or type, for the nodes that stand for what they hold. */
  private readonly inside = new Map<string, number>();

  constructor(readonly report: ProblemReport) {
    this.nodeWeights = new Map(Object.entries(report.measures.nodes));
    for (const rule of report.rules) this.rules.set(rule.code, rule);
    for (const { source, target, weight } of report.measures.links) this.linkWeights.set(linkKey(source, target), weight);
    for (const finding of report.findings) {
      const shown = this.shown(finding);
      const ends = finding.subject.kind === 'node' ? [finding.subject.id] : [finding.subject.source, finding.subject.target];
      for (const id of ends) this.byNode.set(id, [...(this.byNode.get(id) ?? []), shown]);
    }
    for (const [id, weight] of this.nodeWeights) for (const ancestor of ancestorIds(id)) this.inside.set(ancestor, Math.max(this.inside.get(ancestor) ?? 0, weight));
  }

  /** A node weighs what its own findings and links say; a closed folder or file the most of what is inside it. */
  nodeWeight(id: string): number {
    return this.nodeWeights.get(id) ?? this.inside.get(id) ?? 0;
  }

  linkWeight(source: string, target: string): number {
    // a reading that turns the links round (the flow of data) still finds the weight of the link
    return this.linkWeights.get(linkKey(source, target)) ?? this.linkWeights.get(linkKey(target, source)) ?? 0;
  }

  /** What was found about a node, itself or one of its links, heaviest first. */
  verdictOf(id: string): NodeVerdict | undefined {
    const weight = this.nodeWeight(id);
    if (weight === 0) return undefined;
    return { weight, findings: this.byNode.get(id) ?? [] };
  }

  rule(code: string): RuleInfo | undefined {
    return this.rules.get(code);
  }

  /** The findings with the title of their rule, heaviest first. */
  all(): ShownFinding[] {
    return this.report.findings.map((finding) => this.shown(finding));
  }

  private shown(finding: Finding): ShownFinding {
    return { ...finding, title: this.rules.get(finding.code)?.title ?? finding.code };
  }
}
