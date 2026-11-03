/** The kinds of node that stand for a file or a folder of the source tree. */
const FILE_KINDS: ReadonlySet<string> = new Set(['package', 'module']);

/** The part of a node that decides whether it is an envelope. */
export interface EnvelopeCandidate {
  id: string;
  kind: string | null;
}

/**
 * The folders and files that are drawn as the envelope of what they hold instead of as a node: those that are a
 * cluster of their own. One that is too small to be a cluster stays a node, so that it does not vanish.
 */
export function envelopeIds(clusterIds: Iterable<string>, nodes: readonly EnvelopeCandidate[]): Set<string> {
  const clusters = new Set(clusterIds);
  return new Set(nodes.filter((node) => node.kind !== null && FILE_KINDS.has(node.kind) && clusters.has(node.id)).map((node) => node.id));
}
