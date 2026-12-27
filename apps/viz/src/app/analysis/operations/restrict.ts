import { linkKey } from '../../graph/model/graph.model';
import type { Finding, ProblemReport } from './report';

const heaviest = (weights: Map<string, number>, id: string, weight: number): void => void weights.set(id, Math.max(weights.get(id) ?? 0, weight));

/** The report as it would be with only some rules: the findings of those, and the weights they give. */
export function restrictReport(report: ProblemReport, codes: readonly string[] | undefined): ProblemReport {
  if (codes === undefined) return report;
  const findings: Finding[] = report.findings.filter((finding) => codes.includes(finding.code));
  const nodes = new Map<string, number>();
  const links = new Map<string, { source: string; target: string; weight: number }>();
  for (const { subject, weight } of findings) {
    if (subject.kind === 'node') {
      heaviest(nodes, subject.id, weight);
      continue;
    }
    heaviest(nodes, subject.source, weight);
    heaviest(nodes, subject.target, weight);
    const key = linkKey(subject.source, subject.target);
    links.set(key, { source: subject.source, target: subject.target, weight: Math.max(links.get(key)?.weight ?? 0, weight) });
  }
  const byCode = Object.fromEntries(codes.map((code) => [code, findings.filter((finding) => finding.code === code).length]));
  return {
    ...report,
    rules: report.rules.filter((rule) => codes.includes(rule.code)),
    findings,
    measures: { nodes: Object.fromEntries(nodes), links: [...links.values()] },
    summary: { ...report.summary, findings: findings.length, byCode },
  };
}
