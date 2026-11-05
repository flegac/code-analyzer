/** The `problem-digest/1` document of the parser server: the findings of every notion, as data. */
export const LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type Level = (typeof LEVELS)[number];

export interface DigestRule {
  code: string;
  notion: string;
  title: string;
  summary: string;
  why: string;
  weight: string;
  fix: string;
  ignore: string;
  /** Findings of the rule in all, the digest holding only the heaviest. */
  count: number;
  worst: number;
}

export type DigestSubject = { kind: 'node'; id: string } | { kind: 'link'; source: string; target: string; edge: string };

export interface DigestFinding {
  code: string;
  notion: string;
  weight: number;
  level: Level;
  subject: DigestSubject;
  message: string;
  involves?: { id: string; role: string }[];
}

export interface DigestNode {
  kind: string;
  file?: string;
  line?: number;
  endLine?: number;
  usedBy: number;
  uses: number;
}

export interface Digest {
  schema: string;
  project: { name: string; revision?: string; generatedAt: string; languages: string[] };
  audited: { nodes: number; links: number };
  notions: string[];
  rules: DigestRule[];
  findings: DigestFinding[];
  nodes: Record<string, DigestNode>;
}
