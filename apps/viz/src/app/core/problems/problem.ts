import { linkKey } from '../graph/graph.model';
import type { GraphIndex } from './graph-index';

/** One thing a rule found wrong about a node or a link. */
export interface Finding {
  rule: string;
  /** 0 (correct) to 1 (a problem). */
  weight: number;
  detail: string;
}

/** What is known about a node or a link: its weight, and why. */
export interface Verdict {
  /** 0.0 is correct, 1.0 is a problem. */
  weight: number;
  findings: readonly Finding[];
}

export interface ProblemReport {
  notion: NotionId;
  nodes: ReadonlyMap<string, Verdict>;
  links: ReadonlyMap<string, Verdict>;
}

export type NotionId = 'data-oriented' | 'hierarchy' | 'usage';

/** Where a rule writes what it finds. */
export interface Findings {
  node(id: string, weight: number, detail: string): void;
  link(source: string, target: string, weight: number, detail: string): void;
}

/**
 * A way a design goes wrong, with what it means written for the person looking at the graph: the viewer shows these
 * texts, so what is documented is what is computed.
 */
export interface Rule {
  id: string;
  label: string;
  /** What it detects. */
  summary: string;
  /** Why it is a problem. */
  why: string;
  /** How the weight grows, in words and numbers. */
  weight: string;
  /** What the view must hold for the rule to see anything. */
  needs: string;
  appliesTo: 'nodes' | 'links' | 'both';
  check(index: GraphIndex, report: (rule: Rule) => Findings): void;
}

/** A reading of the code and the rules that tell what is wrong in it. */
export interface Notion {
  id: NotionId;
  label: string;
  summary: string;
  rules: readonly Rule[];
}

export const linkId = linkKey;

/** Findings add up so that no weight passes 1: two problems of 0.5 make 0.75. */
export const combined = (weights: readonly number[]): number => 1 - weights.reduce((rest, weight) => rest * (1 - Math.min(1, Math.max(0, weight))), 1);
