import type { CodeGraph } from '../graph/code-graph';
import { GraphIndex } from './graph-index';
import { NOTIONS } from './notions';
import { type Finding, type NotionId, type ProblemReport, type Rule, type Verdict, combined, linkId } from './problem';

/** Below this a finding is noise and is not kept. */
const MIN_WEIGHT = 0.02;
/** A node next to a problem link carries a share of its weight. */
const LINK_SHARE = 0.5;

/**
 * Gives every node and every link of the graph a weight from 0 (correct) to 1 (a problem), by running the rules of the
 * notion. The weight of a node or a link is its findings put together; a node also feels the worst link it has.
 */
export function evaluate(graph: CodeGraph, notion: NotionId): ProblemReport {
  const index = new GraphIndex(graph);
  const nodeFindings = new Map<string, Finding[]>();
  const linkFindings = new Map<string, Finding[]>();
  const add = (map: Map<string, Finding[]>, key: string, finding: Finding) => {
    const list = map.get(key);
    if (list) list.push(finding);
    else map.set(key, [finding]);
  };

  for (const rule of NOTIONS[notion].rules) {
    rule.check(index, (current: Rule) => ({
      node: (id, weight, detail) => weight >= MIN_WEIGHT && add(nodeFindings, id, { rule: current.label, weight, detail }),
      link: (source, target, weight, detail) => weight >= MIN_WEIGHT && add(linkFindings, linkId(source, target), { rule: current.label, weight, detail }),
    }));
  }

  const links = new Map<string, Verdict>([...linkFindings].map(([key, findings]) => [key, verdictOf(findings)] as const));
  for (const edge of index.uses) {
    const verdict = links.get(linkId(edge.source, edge.target));
    if (!verdict || verdict.weight < MIN_WEIGHT) continue;
    const [cause] = verdict.findings;
    for (const [end, other] of [[edge.source, edge.target], [edge.target, edge.source]] as const) {
      add(nodeFindings, end, { rule: 'Problem link', weight: LINK_SHARE * verdict.weight, detail: `with ${shortId(other)}, ${cause.detail}` });
    }
  }
  const nodes = new Map<string, Verdict>([...nodeFindings].map(([key, findings]) => [key, verdictOf(findings)] as const));
  return { notion, nodes, links };
}

/** The last part of an id, to name a node in a sentence. */
const shortId = (id: string): string => (id.includes('::') ? id.slice(id.indexOf('::') + 2) : id).split('/').slice(-2).join('/');

function verdictOf(findings: readonly Finding[]): Verdict {
  const sorted = [...findings].sort((a, b) => b.weight - a.weight);
  return { weight: combined(sorted.map((finding) => finding.weight)), findings: sorted };
}

/** The nodes with the worst weights, worst first. */
export function worstNodes(report: ProblemReport, count: number): { id: string; verdict: Verdict }[] {
  return [...report.nodes]
    .map(([id, verdict]) => ({ id, verdict }))
    .sort((a, b) => b.verdict.weight - a.verdict.weight || a.id.localeCompare(b.id))
    .slice(0, count);
}
